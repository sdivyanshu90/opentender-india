"""Read-only stdio tools for a local procurement index."""

from pathlib import Path

from mcp.server.fastmcp import FastMCP

from .catalog import Catalog


def serve(data: Path) -> None:
    catalog = Catalog(data)
    evidence = catalog.index_evidence()
    server = FastMCP("OpenTender India")

    @server.tool()
    def search_tenders(query: str = "", state: str = "", source: str = "", offset: int = 0, limit: int = 25) -> dict:
        """Search indexed Indian tender notices. Use offset to page and limit to bound the response."""
        return catalog.search(query, state, source, offset, limit)

    @server.tool()
    def get_tender(tender_id: str) -> dict | None:
        """Read the source link, dates, and published details for an indexed tender ID."""
        return catalog.tender(tender_id)

    @server.tool()
    def search_documents(query: str, limit: int = 25) -> list[dict]:
        """Find indexed document and BOQ excerpts with their tender, document and page or worksheet."""
        return catalog.search_evidence(evidence, query, limit)

    @server.tool()
    def search_indian_awards(query: str = "", bidder: str = "", role: str = "", offset: int = 0, limit: int = 25) -> dict:
        """Search World Bank-financed Indian awards by bidder, reported role and contract terms."""
        return catalog.awards(query, bidder, role, offset, limit)

    server.run()
