# Customer master

Open **Customers → Add customer**. The form groups identity, billing and
delivery, and terms and follow-up. An existing customer can be edited without
changing its ID. If a customer is linked to records by name, keep that name
stable and use **Billing name** for a different name on invoices and quotes.
An exact name collision leaves name-only orders undisplayed in either profile
and prevents the PDF from guessing which billing address to include.

The Customers list filters by status, relationship stage and next follow-up.
**Export customers** sends the filtered directory to PDF Studio. On a finance
record with a linked order and customer, **Use credit terms** fills the proposed
due date when clicked. Credit limits are recorded in INR; they do not block
orders, change balances, or rewrite existing due dates. Tax registration is
a reference field, not a validation or tax eligibility decision.

CSV import previews the file before committing. Existing and intra-file exact
duplicates by ID, name, email, phone, or same-country tax reference are skipped.
Invalid rows are shown with reasons. Import is create-only and never auto-merges
records. It stops after the first save failure; rows saved before that remain.

Apply `supabase/customer-master.sql` before deploying to enable the extended
fields and filters. The migration adds one nullable column and does not touch
existing rows or policies. Without the column, base customer workflows remain
available and imports with extended data are rejected rather than silently
dropping that data.

References: [BUSY customer credit terms](https://busy.in/faqs/configurations/master-configuration/31/),
[Bitrix24 CRM companies](https://helpdesk.bitrix24.com/open/25763843/), and
[Bitrix24 duplicate review](https://helpdesk.bitrix24.com/open/25369406/).
