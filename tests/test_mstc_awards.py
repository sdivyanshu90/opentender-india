import json

import pytest

from scrapers.adapters import mstc_awards, world_bank
from scrapers.core.http import FetchResult

HEADER = """<tr><th>Tender No</th><th>Contract No</th><th>Contract/Order Date</th>
<th>Item/Nature of Work</th><th>Nos. of Tenders recd.</th>
<th>Whether Contract awarded to lowest tenderer/Evaluated L1</th>
<th>Name of Contractor</th><th>Value of Contract</th></tr>"""
ROW = """<tr><td>GEM/2026/B/123</td><td>MSTC/HO/1</td><td>06/07/2026</td>
<td>Power &amp; cables</td><td>3</td><td>L1</td><td>Supplier A</td><td>211234</td></tr>"""


def register(body):
    return f"<table><tr><td><table>{HEADER}{body}</table></td></tr></table>"


def test_contract_numbers_keep_separate_awards_and_unknown_l1():
    second = ROW.replace("HO/1", "HO/2").replace("L1", "Supplier A").replace("06/07/2026", "N/A")
    notices = mstc_awards.parse_mstc_awards(register(ROW + second))
    assert len(notices) == 2
    first = notices["MSTC/HO/1"]
    assert first["type"] == "Contract Award"
    assert first["awarded_to_l1"] is True
    assert first["award_date"] == "2026-07-06"
    assert first["bids_received"] == 3
    assert first["contract_value"] == "211234"
    assert first["awards"] == [{"name": "Supplier A", "signed_price": None}]
    assert first["title"] == "Power & cables"
    assert first["url"] == mstc_awards.REGISTER
    assert notices["MSTC/HO/2"]["award_date"] is None
    assert notices["MSTC/HO/2"]["awarded_to_l1"] is None
    assert mstc_awards.parse_mstc_awards(register(ROW.replace("Supplier A", "NA"))) == {}
    with pytest.raises(ValueError, match="Conflicting"):
        mstc_awards.parse_mstc_awards(register(ROW + ROW.replace("211234", "12000")))


def test_sources_refresh_independently_and_invalid_register_does_not_replace_data(tmp_path, monkeypatch):
    path = tmp_path / "india-awards.json"
    path.write_text(json.dumps({"generated_at": "2026-05-01", "next_page": 3, "notices": [{"id": "OP1"}]}))
    html = register(ROW)
    monkeypatch.setattr(mstc_awards.HttpClient, "get", lambda self, url: FetchResult(url, 200, html.encode(), 1))
    assert mstc_awards.refresh_mstc_awards(path) == 1
    first = json.loads(path.read_text())
    assert len(first["notices"]) == 2
    assert first["next_page"] == 3
    assert first["refreshed_at"]["world_bank"] == "2026-05-01"
    monkeypatch.setattr(world_bank, "_fetch_pages", lambda *a, **kw: ({"OP2": {"id": "OP2"}}, 0))
    assert world_bank.write_indian_awards(path) == 2
    updated = json.loads(path.read_text())
    assert updated["refreshed_at"]["mstc"] == first["refreshed_at"]["mstc"]
    assert updated["refreshed_at"]["world_bank"] != "2026-05-01"
    assert {row["id"] for row in updated["notices"]} == {"MSTC/HO/1", "OP1", "OP2"}
    html = "Maintenance"
    with pytest.raises(ValueError, match="No usable awards"):
        mstc_awards.refresh_mstc_awards(path)
    assert json.loads(path.read_text()) == updated
