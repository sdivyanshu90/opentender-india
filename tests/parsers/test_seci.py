"""SECI's paired table cells and GeM/RfS excerpts, reduced to offline fixtures."""

import json
from types import SimpleNamespace

import pytest

from scrapers.adapters import seci
from scrapers.core.http import FetchResult
from scrapers.core.models import CorrigendumRef, TenderDocument

URL = "https://www.seci.co.in/tender-details/Y2J0"
PDF = "https://www.seci.co.in/uploads/tenders/GeM-Bidding-10275164.pdf"
CORR = "https://www.seci.co.in/uploads/tenders/GeM-Bidding-Corr-10275164-1.pdf"
CPPP = "2026_SECI_858848_1"
GEM = "GEM/2026/B/8368500"
DESKTOP = f"""
<table><tr><td><table>
<tr><td>Tender ID</td><td>SECI000303</td><td>Tender Reference No</td><td><span>{GEM}</span></td></tr>
<tr><td>TSC On ETS Portal</td><td></td><td>Tender ID On CPPP</td><td>{CPPP}</td></tr>
<tr><td>Tender Title</td><td>Desktop computers</td><td>Tender Type</td><td>Online</td></tr>
<tr><td>Tender Fee/Bid Processing Fee</td><td></td><td>Cost of RFS</td><td>-</td></tr>
<tr><td>EMD</td><td></td><td>PBG</td><td>3%</td></tr>
<tr><td>Tender Publication Date</td><td>08/12/2026 17:42:32</td>
<td>Pre Bid Meeting Date</td><td>22/12/2026 12:00:00</td></tr>
<tr><td>Bid Submission End Date (Online)</td><td>07/01/2027 18:00:00</td>
<td>Bid Submission End Date (Offline)</td><td>07/01/2027 18:00:00</td></tr>
<tr><td>Bid Open Date</td><td>08/01/2027 18:00:00</td></tr>
</table></td></tr></table>
<table>
<tr><td><a href="/uploads/tenders/GeM-Bidding-Corr-10275164-1.pdf">Corrigendum</a></td><td>18/12/2026 13:43:32</td></tr>
<tr><td><a href="{PDF}">Bid</a></td><td>08/12/2026 17:44:39</td></tr>
<tr><td><a href="{PDF}">Duplicate</a></td><td>08/12/2026 17:44:39</td></tr>
<tr><td><a href="https://unrelated.example/uploads/tenders/other.pdf">Other site</a></td><td>-</td></tr>
<tr><td><a href="/uploads/tenders/%2e%2e%2fother.pdf">Bad path</a></td><td>-</td></tr>
<tr><td>1</td><td>Pre-bid meeting</td><td><a href="/uploads/tenders/corrigendums/Pre-bid.pdf">View Document</a></td>
<td>18/12/2026 13:48:43</td></tr>
</table>"""
STORAGE = """
<table>
<tr><td>Tender ID</td><td>SECI000304</td><td>Tender Reference No</td><td>SECI/C&amp;P/IPP/15/0016/26-27</td></tr>
<tr><td>TSC On ETS Portal</td><td>SECI-2026-TN000041</td><td>Tender ID On CPPP</td><td></td></tr>
<tr><td>Tender Title</td><td>1500 MW/12000 MWh Pumped Storage Plants in India (PSP-II)</td></tr>
<tr><td>Tender Fee/Bid Processing Fee</td><td>As per RfS document</td><td>Cost of RFS</td><td>Rs. 59,000</td></tr>
<tr><td>EMD</td><td>As per RfS document</td></tr>
<tr><td>Bid Submission End Date (Online)</td><td>15/01/2027 18:00:04</td>
<td>Bid Submission End Date (Offline)</td><td>19/01/2027 18:00:22</td></tr>
<tr><td><a href="/uploads/tenders/RfS_storage.pdf">RfS</a></td><td>14/12/2026 21:30:11</td></tr>
</table>"""
MIRROR = {
    "source": "cppp_epublish",
    "authority": seci.AUTHORITY,
    "ref": "SECI/CNP/IPP/15/0016/26-27",
    "title": "1500 MW/12000 MWh Pumped Storage Plants in India",
    "tender_number": "2026_SECI_859570_1",
    "closing_at": "2027-01-19T18:00+05:30",
}


class FixtureClient:
    def __init__(self, detail=DESKTOP, listing=f'<a href="{URL}">View Details</a>'):
        self.pages = {seci.LISTING: listing, URL: detail}
        self.urls = []
        self.pdf = b"%PDF-1.6"

    def get(self, url):
        self.urls.append(url)
        return FetchResult(url, 200 if url in self.pages else 503, self.pages.get(url, "").encode(), 0)

    def download(self, url, *, max_bytes):
        self.urls.append(url)
        assert 0 < max_bytes <= 5 * 1024 * 1024
        return self.pdf


def _pdf(monkeypatch, *texts):
    pages = [SimpleNamespace(extract_text=lambda text=text: text) for text in texts]
    monkeypatch.setattr(seci, "PdfReader", lambda stream: SimpleNamespace(pages=pages))


def test_current_bid_identifiers_documents_and_exemption(monkeypatch):
    _pdf(
        monkeypatch,
        f"Total Quantity 55\nBid Number: {GEM}\nYears of Past Experience Required for\n"
        "same/similar service\n3 Year (s)\nMSE Relaxation for Years of\nExperience and Turnover\nNo",
        "EMD Detail\nआवश्यकता/Required No\nePBG Detail\nePBG Percentage(%) 3.00",
        "MSE Purchase Preference Yes",
    )
    client = FixtureClient()
    rows = seci.fetch_seci([{"tender_number": CPPP, "ref": "GEM/2026/B/999999"}], client=client)
    row = json.loads(json.dumps(rows))[CPPP]
    assert row["gem_number"] == GEM and row["aliases"] == ["SECI000303", GEM]
    assert row["url"] == URL and row["match_method"] == "cppp_id"
    assert row["pre_bid_meeting_at"] == "2026-12-22T12:00:00+05:30"
    assert row["online_at"] == "2027-01-07T18:00:00+05:30" and row["offline_at"] is None
    assert row["opening_at"] == "2027-01-08T18:00:00+05:30"
    assert row["quantity"] == 55 and row["performance_security_pct"] == 3
    assert row["emd_status"] == "exempt" and row["fee_status"] == "unknown"
    assert any(e["url"] == PDF + "#page=2" and e["field"] == "emd" for e in row["evidence"])
    assert client.urls == [seci.LISTING, URL, PDF, CORR]
    assert "3 Year" in row["experience_requirement"]
    assert any(e["field"] == "experience_relaxation" and e["text"].endswith("No") for e in row["evidence"])
    assert any(e["field"] == "purchase_preference" and e["text"].endswith("Yes") for e in row["evidence"])
    docs = [TenderDocument.model_validate(x) for x in row["documents"]]
    assert [d.type for d in docs] == ["corrigendum", "tender", "announcement"]
    (amendment,) = [CorrigendumRef.model_validate(x) for x in row["corrigenda"]]
    assert amendment.published_at.isoformat() == "2026-12-18T13:43:32+05:30"


def test_latest_gem_correction_corroborates_meeting_without_moving_close(monkeypatch):
    _pdf(
        monkeypatch,
        f"Bid Number: {GEM}\nBid Corrigendum\nPre-Bid Date and Time Pre-Bid Venue\n22-12-2026 12:00:00 Online Mode",
    )
    client = FixtureClient(
        DESKTOP + '<table><tr><td><a href="/uploads/tenders/GeM-Bidding-Corr-10275164-2.pdf">'
        "Corrigendum</a></td><td>19/12/2026 12:00:00</td></tr></table>"
    )
    row = seci.fetch_seci(client=client)[CPPP]
    latest = CORR.replace("-1.pdf", "-2.pdf")
    assert client.urls == [seci.LISTING, URL, PDF, latest]
    assert any(e["field"] == "pre_bid_meeting_at" and e["url"] == latest + "#page=1" for e in row["evidence"])
    assert row["online_at"] == "2027-01-07T18:00:00+05:30"


def test_fixed_instruments_and_conflicting_percentage(monkeypatch):
    html = DESKTOP.replace("EMD</td><td>", "EMD</td><td>38,00,000/-")
    html = html.replace("Processing Fee</td><td>", "Processing Fee</td><td>INR 29,500/-")
    html = html.replace("22/12/2026 12:00:00", "01/01/1970 05:30:00")
    _pdf(
        monkeypatch,
        f"Bid Number: {GEM}\nMinimum Average Annual\nTurnover of the bidder "
        "(For the last 3\nFinancial Years)\n570 Lakh (s)",
        "EMD Detail\nEMD Amount 3800000\nePBG Detail\nePBG Percentage(%) 5.00",
    )
    row = seci.fetch_seci(client=FixtureClient(html))[CPPP]
    assert row["emd"] == 3_800_000 and row["fee"] == 29_500
    assert row["emd_status"] == row["fee_status"] == "fixed"
    assert row["pre_bid_meeting_at"] is None
    assert "570 Lakh" in row["turnover_requirement"]
    assert row.get("performance_security_pct") is None
    assert len([e for e in row["evidence"] if e["field"] == "performance_security_pct"]) == 2


def test_unique_structured_reference_with_dates_and_conditional_terms(monkeypatch):
    _pdf(
        monkeypatch,
        "RfS No. SECI/C&P/IPP/15/0016/26-27 dated 14.12.2026",
        "BID PROCESSING FEE\nAmount: INR 20,000/MW + applicable GST subject to a maximum of INR 20,00,000",
        "EARNEST MONEY\nDEPOSIT (EMD) Amount: INR 11,40,000/- per MW (Indian Rupees)",
    )
    row = seci.fetch_seci([MIRROR], client=FixtureClient(STORAGE))[MIRROR["tender_number"]]
    assert row["match_method"] == "buyer_reference_title_date"
    assert row["aliases"] == ["SECI000304", "SECI/C&P/IPP/15/0016/26-27", "SECI-2026-TN000041"]
    assert row["online_at"] == "2027-01-15T18:00:04+05:30"
    assert row["offline_at"] == "2027-01-19T18:00:22+05:30"
    assert row["rfs_cost"] == 59_000 and row["fee"] is None and row["emd"] is None
    assert row["fee_status"] == row["emd_status"] == "conditional"
    assert any("11,40,000/- per MW" in e["text"] and e["url"].endswith("#page=3") for e in row["evidence"])
    assert any("maximum of INR 20,00,000" in e["text"] for e in row["evidence"])


@pytest.mark.parametrize(
    "changes",
    [
        {"title": "Other lot"},
        {"source": "other"},
        {"authority": "A different buyer"},
        {"closing_at": "2027-01-18T18:00+05:30"},
        {"ref": "SECI/CNP/IPP/15/0017/26-27"},
        {"tender_number": "2026_OTHER_859570_1"},
    ],
)
def test_never_join_by_reference_alone(changes):
    assert seci.parse_detail(STORAGE, URL, [MIRROR | changes]) is None


def test_no_ambiguous_match_or_override_of_a_conflicting_id():
    extra = MIRROR | {"tender_number": "2026_SECI_859570_2"}
    assert seci.parse_detail(STORAGE, URL, [MIRROR, extra]) is None
    malformed = STORAGE.replace("ID On CPPP</td><td>", "ID On CPPP</td><td>2026_OTHER_859570_1")
    assert seci.parse_detail(malformed, URL, [MIRROR]) is None


def test_unrelated_rfs_and_missing_evidence_do_not_set_amounts(monkeypatch):
    _pdf(monkeypatch, "RfS No. SECI/C&P/IPP/15/0016/26-270", "BID PROCESSING FEE Amount: INR 20,000/MW")
    row = seci.fetch_seci([MIRROR], client=FixtureClient(STORAGE))[MIRROR["tender_number"]]
    assert row["fee_status"] == row["emd_status"] == "unknown"
    assert row["fee"] is None and row["emd"] is None


@pytest.mark.parametrize(
    "page",
    [
        "Bid Number: GEM/2026/B/12345\nEMD Detail\nRequired No\nePBG Detail",
        f"Bid Number: {GEM}\nEMD Detail\nSee NIT\nePBG Detail\nRequired No",
        f"Bid Number: {GEM}\nMSE Relaxation for Years of Experience and Turnover\nNo",
    ],
)
def test_no_exemption_from_another_bid_or_another_field(monkeypatch, page):
    _pdf(monkeypatch, page)
    assert seci.fetch_seci(client=FixtureClient())[CPPP]["emd_status"] == "unknown"


def test_bounded_scan_isolates_an_unavailable_detail_and_rejects_bad_pdf():
    client = FixtureClient(
        listing=f"""
        <a href="https://unrelated.example/tender-details/invalid"></a>
        <a href="/tender-details/offline"></a><a href="/tender-details/offline"></a>
        <a href="{URL}"></a><a href="/tender-details/outside-limit"></a>"""
    )
    client.pdf = b"<html>not a PDF</html>"
    row = seci.fetch_seci(client=client, limit=2)[CPPP]
    assert client.urls == [seci.LISTING, "https://www.seci.co.in/tender-details/offline", URL, PDF, CORR]
    assert row["emd_status"] == "unknown" and row["emd"] is None
    assert row["documents"] and row["pre_bid_meeting_at"]


def test_duplicate_buyer_claims_and_interstitials_are_not_fresh_observations():
    other = "https://www.seci.co.in/tender-details/second"
    client = FixtureClient(listing=f'<a href="{URL}"></a><a href="{other}"></a>')
    client.pages[other] = DESKTOP.replace(GEM, "GEM/2026/B/123456")
    assert seci.fetch_seci(client=client) == {}
    with pytest.raises(ValueError):
        seci.fetch_seci(client=FixtureClient(listing="<html>maintenance</html>"))
