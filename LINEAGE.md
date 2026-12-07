# Data lineage

Open the dashboard and choose **Lineage** in the sidebar (`/#lineage`).

## What it shows
Four stages, left to right: collection point, purpose, system, third party.
Each line is a real flow built from the app's live data (purposes, systems, records,
vendors, scan results, holds, withdrawals). Assigning a purpose in Data Inventory,
withdrawing consent or deleting records changes the graph.

- Click a box to trace everything upstream and downstream, with an impact summary.
- Click a line for the data carried, legal basis, record count and retention rules.
- Click a finding to highlight its path.
- Pick a customer under "Trace one customer" to see only that person's data.

## Findings it raises
- PII found by scans with no approved purpose
- Data held without active consent (per customer)
- Data remaining after a withdrawal
- Vendors receiving data no purpose needs, expired assessments, vendors with no connected system
- Legal holds that block deletion

## API
- `GET /api/lineage/graph` returns nodes, edges, findings and a summary. Add `?customerId=C100` for a customer trace.
- `GET /api/lineage/export` downloads every flow as CSV (useful as RoPA input).
- `GET /api/lineage` is the original purpose-to-system endpoint, left unchanged.

## Known limits (seed data)
- `sources` in `server.js` (which channel collects for which purpose) is demo data.
  Replace it with a real capture log. Until then, collection lines stay faded in a customer trace.
- Flows between systems (for example CRM to data warehouse) are not modelled yet. The graph
  follows purpose to store, not system to system.


## Digital lending walkthrough (simulated)
The dashboard includes a **Digital Lending Demo** page. It walks through a mock borrower journey:
Mobile App -> API Gateway -> LOS -> KYC / Credit Bureau / Bank Verification / Fraud -> LMS -> SMS/Email/CRM.
Use **Run complete loan journey** to create simulated system-to-system transfer events. These events are separate from the purpose-to-system lineage graph and are not proof of a real external API call.
The mock customer is Rahul Kumar (`CUST-1001`), application `LOAN-1001`, with an illustrative loan amount and credit score. All providers and results are simulated.
