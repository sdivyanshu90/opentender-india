"""Reduced fixtures for the public IREL listing and paired detail cells."""

import json

import pytest

from scrapers.adapters import irel
from scrapers.core.http import FetchResult
from scrapers.core.models import CorrigendumRef, TenderDocument

CPPP = "2026_IRELD_860099_1"
GEM = "GEM/2026/B/8425608"
CANDIDATE = {"source": "cppp_epublish", "tender_number": CPPP, "ref": GEM}
DETAIL = "https://www.irel.co.in/tender-view?Id=1105838"
FILE = "/documents/20126/251538/IREL.+%2819%29.pdf/d65e78ad-0113-3157-acb8-a53b077eb383?t=1798094564411"
AMENDMENT = "/documents/20126/0/addendum.pdf/11c1c894-5013-835b-f4b4-56c41ee4f47f?t=1798111088188"


def listing(gem=GEM, href="/tender-view?Id=1105838"):
    return f"""<table><tr><td>4</td><td>{gem}</td><td>Gases</td><td>RED</td>
    <td>Description</td><td>22/12/2026</td><td>12/01/2027</td><td><a href="{href}">View</a></td></tr></table>"""


def detail(gem=GEM, value="Rs.10,46,070/-", emd="Rs.20,000/-", extra=""):
    return f"""<table>
    <tr><td>Tender Reference Number</td><td colspan="5"><b>{gem}</b></td></tr>
    <tr><td>Tender Title</td><td colspan="5">Industrial gases</td></tr>
    <tr><td>Estimated Cost</td><td>{value}</td><td>EMD</td><td>{emd}</td></tr>
    <tr><td>Publication Date</td><td>22/12/2026</td></tr>
    <tr><td>Expiry Date</td><td>12/01/2027</td></tr>
    <tr><td>Tender Attachments</td><td><a href="{FILE}">View</a></td></tr>
    {extra}</table><footer><a href="{AMENDMENT}">Unrelated</a></footer>"""


class FixtureClient:
    def __init__(self, table=None, page=None):
        self.pages = {irel.LISTING: table or listing(), DETAIL: page or detail()}
        self.calls = []

    def get(self, url):
        self.calls.append(url)
        return FetchResult(url, 200, self.pages[url].encode(), 0)


def test_exact_bid_identity_amounts_and_evidence():
    client = FixtureClient(page=detail(gem=f"{GEM} Dated: 22-12-2026"))
    rows = irel.fetch_irel(iter([dict(CANDIDATE, ref=f"{GEM.lower()} Dated-22-12-2026")]), client=client)
    row = json.loads(json.dumps(rows))[CPPP]
    assert client.calls == [irel.LISTING, DETAIL]
    assert row["gem_number"] == GEM and GEM in row["aliases"]
    assert row["irel_id"] == "1105838" and row["tender_number"] == CPPP
    assert row["value"] == 1046070 and row["emd"] == 20000 and row["emd_status"] == "fixed"
    assert row["url"] == DETAIL and row["observed_at"]
    assert all(e["url"] == DETAIL for e in row["evidence"])
    assert {"field": "value", "text": "Estimated Cost: Rs.10,46,070/-", "url": DETAIL} in row["evidence"]
    assert not any(row.get(k) for k in ("online_at", "closing_at", "offline_at"))
    assert row["published_at"] == "2026-12-22"
    assert {"field": "published_at", "text": "Publication Date: 22/12/2026", "url": DETAIL} in row["evidence"]
    assert not row["corrigenda"] and len(row["documents"]) == 1
    doc = TenderDocument.model_validate(row["documents"][0])
    assert doc.title == "IREL. (19).pdf" and doc.source_url == "https://www.irel.co.in" + FILE


@pytest.mark.parametrize("html", [
    detail(gem=f"{GEM} Dated: 19-12-2026").replace("Publication Date", "Unknown"),
    detail().replace("22/12/2026", "31/02/2026"),
    detail(extra="<tr><td>Publication Date</td><td>21/12/2026</td></tr>"),
])
def test_missing_invalid_or_conflicting_publication_dates_are_not_guessed(html):
    row = irel.parse_detail(html, DETAIL, cppp=CPPP, gem=GEM)
    assert row["value"] == 1046070 and row["published_at"] is None
    assert all(item["field"] != "published_at" for item in row["evidence"])


@pytest.mark.parametrize(("amount", "emd", "expected", "deposit", "status"), [
    ("Rs.27,15, 888/-", "Rs.Nil/-", 2715888, 0, "exempt"),
    ("Not disclosed", "Rs.0/-", None, 0, "exempt"),
    ("Rs.0/-", "NA", None, None, "unknown"),
    ("Rs.42,500 + taxes", "2% of estimate", None, None, "conditional"),
])
def test_unpriced_and_conditional_terms(amount, emd, expected, deposit, status):
    row = irel.parse_detail(detail(value=amount, emd=emd), DETAIL, cppp=CPPP, gem=GEM)
    assert (row["value"], row["emd"], row["emd_status"]) == (expected, deposit, status)


def test_only_buyer_attachments_and_corrigenda_are_retained():
    links = [AMENDMENT, "https://other.invalid" + FILE, FILE.replace("IREL.", "%2F"), FILE + "&extra=1"]
    anchors = "".join(f'<a href="{href}">View</a>' for href in links)
    row = irel.parse_detail(
        detail(extra=f"<tr><td>Corrigendum Attachments</td><td>{anchors}</td></tr>"), DETAIL, cppp=CPPP, gem=GEM
    )
    assert [doc["type"] for doc in row["documents"]] == ["tender", "corrigendum"]
    assert len(row["corrigenda"]) == 1
    change = CorrigendumRef.model_validate(row["corrigenda"][0])
    assert change.source_url == "https://www.irel.co.in" + AMENDMENT and change.published_at is None


def test_rejects_non_mirrors_and_ambiguous_official_lots_before_network():
    client = FixtureClient()
    for rows in [
        [dict(CANDIDATE, source="gem_bids")],
        [dict(CANDIDATE, tender_number="2026_OTHER_860099_1")],
        [dict(CANDIDATE, ref=f"{GEM} and GEM/2026/B/001")],
        [dict(CANDIDATE, ref=f"{GEM}/2")],
        [CANDIDATE, dict(CANDIDATE, tender_number="2026_IRELD_860099_2")],
        [CANDIDATE, dict(CANDIDATE, ref="GEM/2026/B/7654321")],
    ]:
        assert irel.fetch_irel(rows, client=client) == {}
    assert irel.fetch_irel([CANDIDATE], limit=0, client=client) == {}
    assert not client.calls


def test_rejects_mismatches_and_duplicate_listing_targets():
    client = FixtureClient(table=listing() + listing(href="/tender-view?Id=1234"))
    assert irel.fetch_irel([CANDIDATE], client=client) == {}
    assert client.calls == [irel.LISTING]
    for html in [detail(GEM + "2"), detail(extra="<tr><td>EMD</td><td>900</td></tr>"), "provide captcha"]:
        assert irel.fetch_irel([CANDIDATE], client=FixtureClient(page=html)) == {}
    for table in [listing(href="https://other.invalid/tender-view?Id=123"), "maintenance"]:
        with pytest.raises(ValueError):
            irel.fetch_irel([CANDIDATE], client=FixtureClient(table=table))


def test_limit_counts_only_matching_details():
    second = dict(CANDIDATE, ref="GEM/2026/B/7654321", tender_number="2026_IRELD_12345_1")
    client = FixtureClient(table=listing(GEM + "2", "/tender-view?Id=80") + listing()
                           + listing(second["ref"], "/tender-view?Id=70"))
    assert set(irel.fetch_irel([CANDIDATE, second], client=client, limit=1)) == {CPPP}
    assert client.calls == [irel.LISTING, DETAIL]
