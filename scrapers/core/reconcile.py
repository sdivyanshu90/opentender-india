"""Reconcile publication mirrors at release time without rewriting acquired evidence."""

from __future__ import annotations

import gzip
import json
import logging
import re
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

from scrapers.core.models import canonical_id_for, gepnic_provisional_id

_GEM = re.compile(r"\bGEM/\d{4}/[BR]/\d+\b", re.I)
_BOQ = re.compile(r"\bboq\b|bill of quantit|\.xlsx?\b", re.I)
_SNAPSHOT = "buyer-notices.json"
log = logging.getLogger("opentender.reconcile")


def gem_number(text: str | None) -> str | None:
    numbers = {m.upper() for m in _GEM.findall(text or "")}
    return next(iter(numbers)) if len(numbers) == 1 else None


def recent_mirrors(store, *, days: int = 7) -> list[dict]:
    """Only materialize recent CPPP mirrors. Older caches do not store public references in state."""
    cutoff = (datetime.now().astimezone() - timedelta(days=days)).timestamp()
    rows = []
    for cid, meta in store._state.items():
        if meta.get("source") != "cppp_epublish" or not meta.get("closing_at"):
            continue
        if datetime.fromisoformat(meta["closing_at"]).timestamp() < cutoff:
            continue
        rec = store.existing(cid)
        if rec:
            rows.append({"source": rec.identity.source, "authority": rec.organization.authority,
                         "tender_number": rec.identity.tender_number or rec.identity.source_tender_id,
                         "ref": rec.identity.reference_number, "closing_at": meta["closing_at"],
                         "title": rec.procurement.title})
    return sorted(rows, key=lambda row: datetime.fromisoformat(row["closing_at"]).timestamp())


def gem_recheck_numbers(store, buyers: dict, now: datetime) -> list[str]:
    """Prioritize known reissues, then imminent bids, then recently closed bids."""
    upcoming: list[tuple[float, str]] = []
    elapsed: list[tuple[float, str]] = []
    replacements: list[str] = []
    cutoff = (now - timedelta(days=7)).timestamp()
    for cid, meta in store._state.items():
        source = meta.get("source")
        if source not in ("cppp_epublish", "gem_bids", "sail_tenders") or not meta.get("closing_at"):
            continue
        closing = datetime.fromisoformat(meta["closing_at"]).timestamp()
        if closing < cutoff or meta.get("status") in ("cancelled", "awarded", "retendered"):
            continue
        record = store.existing(cid)
        if record is None:
            continue
        identity = record.identity
        public_id = identity.tender_number or identity.source_tender_id
        number = gem_number(public_id if source == "gem_bids" else identity.reference_number)
        if not number:
            continue
        current = gem_number(buyers.get(public_id, {}).get("gem_number"))
        if current and current != number:
            replacements.extend((number, current))
        elif closing > now.timestamp():
            upcoming.append((closing, number))
        else:
            elapsed.append((-closing, number))
    ordered = [number for _, number in sorted(upcoming) + sorted(elapsed)]
    return list(dict.fromkeys(replacements + ordered))


def read_buyers(root: Path) -> dict:
    file = root / _SNAPSHOT
    return json.loads(file.read_text("utf-8")) if file.exists() else {}


def update_buyers(root: Path, fresh: dict) -> int:
    if not fresh:
        raise ValueError("Buyer returned no matched notices. Keeping previous evidence.")
    previous = read_buyers(root)
    for number, item in fresh.items():
        old = previous.get(number, {})
        observed = item["observed_at"]
        same = bool(old) and old.get("reference") == item.get("reference")
        item["first_seen_at"] = old.get("first_seen_at", observed) if same else observed
        keys = ("reference", "online_at", "offline_at", "pre_bid_meeting_at", "value", "emd", "fee", "corrigenda",
                "emd_status", "fee_status", "opening_at", "experience_requirement", "turnover_requirement")
        unchanged = same and all(item.get(key) == old.get(key) for key in keys)
        item["modified_at"] = old.get("modified_at", observed) if unchanged else observed
        item["changes"] = list(old.get("changes", [])) if same else []
        if same and not unchanged:
            for key in keys:
                before, after = old.get(key), item.get(key)
                if key == "corrigenda":
                    before, after = len(before or []), len(after or [])
                if before is None or after is None or "unknown" in (before, after):
                    continue
                _event(item, key, before, after, observed)
            item["changes"] = item["changes"][-50:]
    root.mkdir(exist_ok=True, parents=True)
    file = root / _SNAPSHOT
    tmp = file.with_suffix(".tmp")
    tmp.write_text(json.dumps({**previous, **fresh}, ensure_ascii=False), "utf-8")
    tmp.replace(file)
    return len(fresh)


def _merge(row: dict, other: dict) -> None:
    """Preserve old links and carry over evidence when a record acquires a confirmed identity."""
    row.setdefault("previous_ids", []).extend([other["id"], *other.get("previous_ids", [])])
    for key in ("emd", "value", "fee", "category", "state", "district", "city", "pre_bid_meeting_at",
                "turnover_requirement", "experience_requirement", "prequalification_text", "performance_security_pct",
                "opening_at", "clarification_end"):
        if row.get(key) is None and other.get(key) is not None:
            row[key] = other[key]
            if key == "state" and other.get("state_inferred"):
                row["state_inferred"] = True
    for key, unique in (("documents", "source_url"), ("corrigenda", "source_ref")):
        # GePNIC may give different attachments the same portal landing URL.
        by_key = {(item.get(unique), item.get("title") if key == "documents" or not item.get(unique) else None): item
                  for item in other.get(key, []) + row.get(key, [])}
        row[key] = list(by_key.values())
    row["changes"] = sorted(row.get("changes", []) + other.get("changes", []), key=lambda x: x["detected_at"])[-50:]
    row["first_seen_at"] = min(row["first_seen_at"], other["first_seen_at"], key=datetime.fromisoformat)


def _provisional_duplicates(rows: list[dict]) -> set[str]:
    groups = defaultdict(list)
    for row in rows:
        key = tuple(row.get(k) for k in ("source", "authority", "title", "ref", "published_at", "closing_at", "status"))
        if all(key) and (row["source"].startswith("gepnic_") or row["source"] == "cppp_epublish"):
            groups[key].append(row)
    removed = set()
    for group in groups.values():
        if len(group) != 2 or sum(bool(r.get("tender_number")) for r in group) != 1:
            continue
        numbered, provisional = sorted(group, key=lambda r: not r.get("tender_number"))
        if numbered["source"] == "cppp_epublish":
            key_id = gepnic_provisional_id(provisional["title"], provisional["ref"])
            if provisional["id"] != canonical_id_for("cppp_epublish", key_id):
                continue
        # Never combine two official lots or rows with conflicting work or payment information.
        if any(numbered.get(k) is not None and provisional.get(k) is not None and numbered[k] != provisional[k]
               for k in ("value", "emd", "fee", "state", "district", "city", "opening_at")):
            continue
        _merge(numbered, provisional)
        removed.add(provisional["id"])
    return removed


def _portal_mirrors(rows: list[dict], removed: set[str]) -> None:
    """Match complete GePNIC IDs, including the lot, only on known mirror pairs."""
    groups = defaultdict(list)
    for row in rows:
        source = row["source"]
        if row["id"] in removed or not (source == "cppp_state" or source.startswith("gepnic_")):
            continue
        number = row.get("tender_number") or ""
        if re.fullmatch(r"20\d\d_[A-Za-z0-9]+_\d+_\d+", number):
            groups[number].append(row)
    for group in groups.values():
        if len(group) != 2:
            continue
        first, second = sorted(group, key=lambda row: row["source"])
        pair = first["source"], second["source"]
        required: tuple[str, ...]
        if pair == ("gepnic_bel", "gepnic_gsl"):
            keep, other = first, second
            required = ("authority", "title", "ref", "closing_at", "status")
        elif first["source"] == "cppp_state" and second["source"].startswith("gepnic_"):
            keep, other = second, first
            required = ("state", "title")
            # A terminal notice on either side must not silently become a live bid.
            if first["status"] in ("cancelled", "awarded", "retendered") and first["status"] != second["status"]:
                continue
        else:
            continue
        if any(not keep.get(k) or keep[k] != other.get(k) for k in required):
            continue
        if other.get("ref") and other["ref"] != keep.get("ref"):
            keep.setdefault("aliases", []).append(other["ref"])
        keep["mirror_source"] = other["source"]
        _merge(keep, other)
        removed.add(other["id"])


def _isro_mirrors(rows: list[dict], removed: set[str]) -> None:
    """Link one-to-one ISRO submissions to ePublishing using centre-specific references."""
    direct = {row["tender_number"]: row for row in rows if row["source"] == "isro_tenders"
              and re.fullmatch(r"[A-Z]{2}20\d{10}", row.get("tender_number") or "")}
    if not direct:
        return
    matches = defaultdict(list)
    for row in rows:
        if row["source"] != "cppp_epublish" or not row.get("ref") or row["id"] in removed:
            continue
        if not re.search(r"Indian Space Research Organisation|Department of Space|Satish Dhawan Space Centre|\bISRO\b",
                         row.get("authority") or "", re.I):
            continue
        ref = re.sub(r"\s+", "", row["ref"]).upper()
        code = ref.rsplit("/", 1)[-1]
        if code in direct:
            matches[code].append(row)
        elif re.fullmatch(r"SAC/HPUR/SA20\d{8}", ref):
            # Some SAC notices omit the final revision. Require the exact title too.
            code += "01"
            if code in direct and row.get("title") and row["title"] == direct[code]["title"]:
                matches[code].append(row)
        elif re.fullmatch(r"SDSCSHAR/[^/]+/[^/]+/20\d{8}", ref):
            # Only SDSC SHAR uses this unprefixed shorthand. Never match across centres.
            code = f"SH{code}01"
            if code in direct and row.get("closing_at") and datetime.fromisoformat(row["closing_at"]) == (
                datetime.fromisoformat(direct[code]["closing_at"])
            ):
                matches[code].append(row)
    for code, candidates in matches.items():
        if len(candidates) != 1:
            continue
        notice = candidates[0]
        submission = direct[code]
        if notice.get("buyer_source") or notice.get("replaced_by"):
            continue
        notice["buyer_source"] = submission["source"]
        notice["buyer_url"] = notice["submission_url"] = submission["url"]
        seen = submission["last_seen_at"]
        notice["buyer_observed_at"] = seen
        if not notice.get("tender_number"):
            notice["tender_number"] = code
        else:
            notice.setdefault("aliases", []).append(code)
        if not notice.get("title") or notice["title"] == notice["ref"]:
            notice["title"] = submission["title"]
        elif submission["title"] != notice["title"]:
            notice["buyer_title"] = submission["title"]
        # A mirror may be checked repeatedly without reflecting an extension.
        # Submission dates prevail unless the mirror has a newer published amendment.
        checked = notice.get("last_seen_at") or notice["first_seen_at"]
        changed = [entry["published_at"] for entry in notice.get("corrigenda", []) if entry.get("published_at")]
        newer = any(datetime.fromisoformat(stamp).timestamp() > datetime.fromisoformat(seen).timestamp()
                    for stamp in changed)
        if notice["status"] in ("active", "closed", "unknown") and not newer:
            before = notice.get("closing_at")
            after = submission["closing_at"]
            if before and datetime.fromisoformat(before) != datetime.fromisoformat(after):
                _event(notice, "Online deadline", before, after, submission["first_seen_at"])
            notice["status"] = submission["status"]
            notice["closing_at"] = after
            notice["opening_at"] = submission.get("opening_at") or notice.get("opening_at")
        notice["last_seen_at"] = max(checked, seen, key=datetime.fromisoformat)
        _merge(notice, submission)
        removed.add(submission["id"])


def _buyer_fields(row: dict, buyer: dict) -> None:
    row["buyer_url"] = buyer["url"]
    row["buyer_observed_at"] = buyer["observed_at"]
    if buyer.get("source"):
        row["buyer_source"] = buyer["source"]
    if buyer.get("published_at") and row["url"] != buyer["url"]:
        row["buyer_published_at"] = buyer["published_at"]
    row["aliases"] = list(dict.fromkeys([*row.get("aliases", []), *buyer.get("aliases", [])]))
    row["evidence"] = buyer.get("evidence", [])
    for event in buyer.get("changes", []):
        if event not in row["changes"]:
            row["changes"].append(event)
    for key in ("quantity", "performance_security_pct", "experience_requirement", "turnover_requirement",
                "offline_at", "pre_bid_meeting_at", "opening_at", "value", "emd", "fee", "emd_status", "fee_status"):
        if buyer.get(key) not in (None, "unknown"):
            row[key] = buyer[key]
    if row.get("emd_status") in ("exempt", "conditional"):
        row["emd"] = None
    if row.get("fee_status") in ("exempt", "conditional"):
        row["fee"] = None
    for key in ("documents", "corrigenda"):
        for item in buyer.get(key, []):
            if item not in row[key]:
                row[key].append(item)
    if buyer.get("online_at"):
        row["closing_at"] = buyer["online_at"]


def _event(row: dict, field: str, old, new, when: str) -> None:
    if old == new or not when:
        return
    row["changes"].append({"field": field, "old": old, "new": new, "detected_at": when,
                           "severity": "CRITICAL", "summary": f"{field}: {old} → {new}"})


def _replacement(row: dict, buyer: dict, number: str) -> dict:
    # Amounts, files and approvals on the old tender are not evidence for the replacement.
    return {
        "id": canonical_id_for("gem_bids", number), "tender_number": number, "ref": row["tender_number"],
        "source": buyer.get("source", "seci"), "authority": buyer.get("authority") or row["authority"],
        "title": buyer.get("title") or row["title"], "published_at": buyer.get("published_at"),
        "first_seen_at": buyer.get("first_seen_at", buyer["observed_at"]), "last_seen_at": buyer["observed_at"],
        "closing_at": buyer.get("online_at"), "status": "active" if buyer.get("online_at") else "unknown",
        "url": buyer["url"], "portal": buyer["url"], "type": None, "category": None,
        "state": None, "city": None, "value": None, "emd": None, "changes": [], "documents": [], "corrigenda": [],
    }


def reconcile(rows: list[dict], buyers: dict, now: datetime) -> list[dict]:
    """Combine exact mirrors, retain cancelled numbers, and prefer submission-portal observations."""
    removed = _provisional_duplicates(rows)
    direct = {r["tender_number"]: r for r in rows if r["source"] == "gem_bids" and r.get("tender_number")}
    mirrors = defaultdict(list)
    additions = []
    # Some buyer notices are absent from the mirror. Keep a stable ID if CPPP appears later.
    present = {row["tender_number"] for row in rows if row["source"] == "cppp_epublish"}
    for tender_number, buyer in buyers.items():
        if tender_number in present or not buyer.get("title") or not buyer.get("online_at"):
            continue
        row = _replacement({"tender_number": tender_number}, buyer, tender_number)
        row["id"] = canonical_id_for("cppp_epublish", tender_number)
        row["ref"] = buyer.get("reference")
        _buyer_fields(row, buyer)
        additions.append(row)
        if number := gem_number(row["ref"]):
            mirrors[number].append(row)

    for row in rows:
        if row["source"] != "cppp_epublish" or row["id"] in removed:
            continue
        number = gem_number(row.get("ref"))
        buyer = buyers.get(row.get("tender_number"))
        # A match made by reference is only valid while that relationship still holds.
        if buyer and buyer.get("match_method") == "gem_number" and number != buyer.get("gem_number"):
            buyer = None
        # A cached buyer observation predating this notice cannot establish a reissue or an extension.
        if buyer and row.get("published_at") and (
            datetime.fromisoformat(buyer["observed_at"]) < datetime.fromisoformat(row["published_at"])
        ):
            buyer = None
        if buyer:
            changed_at = buyer.get("first_seen_at", buyer["observed_at"])
            current = gem_number(buyer.get("gem_number"))
            if current and number and current != number:
                replacement = direct.get(current)
                if replacement is None:
                    replacement = _replacement(row, buyer, current)
                    additions.append(replacement)
                    direct[current] = replacement
                row["replaced_by"] = current
                row["buyer_url"] = buyer["url"]
                replacement["replaces"] = number
                replacement.setdefault("aliases", []).append(row["tender_number"])
                old = row["status"]
                if old not in ("cancelled", "awarded"):
                    row["status"] = "retendered"
                _event(row, "replacement", number, current, changed_at)
                original_deadline = replacement.get("closing_at")
                _buyer_fields(replacement, buyer)
                if original_deadline and replacement["source"] == "gem_bids":
                    replacement["closing_at"] = original_deadline
            else:
                before = row.get("closing_at")
                _buyer_fields(row, buyer)
                if current:
                    number = current
                    if current != row.get("ref"):
                        row["aliases"].append(current)
                if before and row.get("closing_at"):
                    old_at = datetime.fromisoformat(before)
                    new_at = datetime.fromisoformat(row["closing_at"])
                    if old_at.replace(second=0, microsecond=0) != new_at.replace(second=0, microsecond=0):
                        if not any(c["field"] == "online_at" for c in buyer.get("changes", [])):
                            _event(row, "Online deadline", before, row["closing_at"], changed_at)
                    elif old_at.second == 0:
                        row["closing_at"] = before
        if number:
            mirrors[number].append(row)

    for row in rows:
        if row["source"] == "sail_tenders" and (number := gem_number(row.get("ref"))):
            mirrors[number].append(row)
    for number, group in mirrors.items():
        # Keep a SAIL buyer ID and the CPPP publication searchable under the
        # same bid only for a unique, exact GeM number on both sides.
        if len(group) == 2 and {r["source"] for r in group} == {"sail_tenders", "cppp_epublish"}:
            publication, buyer_row = sorted(group, key=lambda r: r["source"])
            if not publication.get("buyer_source") and not publication.get("replaced_by"):
                publication["buyer_source"] = buyer_row["source"]
                publication["buyer_url"] = buyer_row["url"]
                publication["buyer_title"] = buyer_row["title"]
                publication["buyer_observed_at"] = buyer_row["last_seen_at"]
                publication.setdefault("aliases", []).append(buyer_row["tender_number"])
                _merge(publication, buyer_row)
                removed.add(buyer_row["id"])
                group = [publication]
        origin = direct.get(number)
        if not origin or origin["source"] != "gem_bids":
            continue
        for row in group:
            row["submission_url"] = origin["url"]
            # A cancelled auction with a parent bid reference is a separate procurement stage.
            if origin["status"] == "cancelled":
                # Prefer the stored status transition over an inferred first observation.
                if not any(item.get("field") == "status" and item.get("new") == "cancelled"
                           for item in origin.get("changes", [])):
                    _event(row, "status", row["status"], "cancelled", origin["first_seen_at"])
                row["status"] = "cancelled"
            if len(group) != 1:
                continue
            if row["status"] not in ("retendered", "cancelled", "awarded") and origin.get("closing_at"):
                row["closing_at"] = origin["closing_at"]
                row["status"] = origin["status"]
            row["last_seen_at"] = max(filter(None, (row.get("last_seen_at"), origin.get("last_seen_at"))),
                                      key=datetime.fromisoformat, default=None)
            _merge(row, origin)
            if origin.get("replaces"):
                row["replaces"] = origin["replaces"]
            removed.add(origin["id"])

    _portal_mirrors(rows, removed)
    _isro_mirrors(rows, removed)
    result = []
    for row in rows + additions:
        if row["id"] in removed:
            continue
        if row["status"] == "active" and row.get("closing_at") and datetime.fromisoformat(row["closing_at"]) <= now:
            row["status"] = "closed"
        if row.get("corrigenda") is not None:
            row["corrigenda_count"] = len(row["corrigenda"])
        changes = row.get("changes", [])
        if changes:
            row["change_count"] = len({c["detected_at"] for c in changes})
            row["latest_change_at"] = max((c["detected_at"] for c in changes), key=datetime.fromisoformat)
        if row.get("documents"):
            row["document_count"] = len(row["documents"])
        if row.get("emd_status") in ("exempt", "conditional"):
            row["emd"] = None
        if row.get("emd") is not None:
            row.setdefault("emd_status", "fixed")
        result.append(row)
    return result


def searchable_evidence(row: dict, text_dir: Path, available: set[str]) -> None:
    """Only include bounded excerpts. Full documents and page citations stay in the detail service."""
    docs, boq = [], []
    for evidence in row.get("evidence", []):
        docs.append(evidence["text"])
    for doc in row.get("documents", []):
        name = doc["title"]
        docs.append(name)
        if _BOQ.search(name) or (doc.get("type") or "").lower() == "boq":
            boq.append(name)
    for cid in (row["id"], *row.get("previous_ids", [])):
        if cid not in available:
            continue
        try:
            pages = json.loads(gzip.decompress((text_dir / f"{cid}.json.gz").read_bytes()))
        except (OSError, ValueError):
            log.warning("Skipping unreadable document text for %s", cid)
            continue
        for page in pages:
            label = str(page.get("doc") or "")
            text = " ".join((page.get("text") or "").split())
            docs.append(text)
            if _BOQ.search(label + " " + str(page.get("sheet") or "")):
                boq.append(text)
    if docs:
        row["document_text"] = "\n".join(docs)[:4000]
    if boq:
        row["boq_text"] = "\n".join(boq)[:4000]
