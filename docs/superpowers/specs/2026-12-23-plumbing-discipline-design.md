# Plumbing discipline: design

Approved by the user on 2026-12-23.

- Third discipline next to HVAC and Fire Fighting with its own project file (`.mepplumb`).
- One code per project. IPC and UPC have their own tables. SBC 701 uses the IPC tables (same structure). ECP 301 and the UAE codes run on IPC or UPC tables, and every output says so until their own tables are checked.
- `engine/plumbing/`: `codes` (tables), `pipes` (sizes and losses), `routing` (orthogonal trees on the plan), `water` (demand, pressure zones, tanks, pumps, hot water), `drainage` (stacks, vents, storm, garage, sumps, chambers), `design` (one result with checks), `plumbingFile`.
- Pressure: roof booster for the top storeys, gravity from the roof tank, booster zones from the ground tank for the rest. A zone never exceeds the static limit. A PRV is reported only for a storey that no zone can serve.
- Input works with quantities per level, or with fixtures placed on the plan. Plan coordinates are metres, y down, shared by all levels; shafts are project wide.
- A level can stand for several equal storeys.
- Sheets `P-001` to `P-6xx` through the shared drawing engine, plus a printable calculation report.
- Values that are engineering defaults and not code values are marked as such on the sheets.
