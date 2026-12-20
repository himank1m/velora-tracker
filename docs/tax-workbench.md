# Velora Tax Workbench

Use **Intelligence → Tax Workbench**, or open it from Finance. Available to CEO,
Company Manager, and Finance Manager. Guest calculations use the isolated guest
workspace. The module takes explicit transaction assumptions, not live financial
records. It never changes a quote, ledger, customer or database record.

## Initial country coverage

| Market | Mode | Official reference |
| --- | --- | --- |
| India | User-entered GST, model IGST or CGST and SGST/UTGST | [CBIC](https://cbic-gst.gov.in/about-gst.html) |
| United States | User-entered state and local sales tax | [USAGov](https://www.usa.gov/state-taxes) |
| United Kingdom | Standard VAT reference or verified manual rate | [HMRC](https://www.gov.uk/vat-rates) |
| Brazil | Confirmed tax amounts, not a statutory calculator | [Receita Federal](https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/acoes-e-programas/reforma-tributaria-do-consumo/entenda) |
| United Arab Emirates | Standard VAT reference or verified manual rate | [Federal Tax Authority](https://tax.gov.ae/en/faq.aspx?keyword=Does+VAT+apply+to+all+goods+and+services) |
| Russia | 2026-onward standard VAT reference or verified manual rate | [Federal Tax Service](https://www.nalog.gov.ru/new2026/) |

Rate presets are general references, not eligibility decisions. The date only
guards the start of each built-in standard reference. Verify applicability at
the transaction date. Zero must be entered intentionally when applicable.
Figures assume one taxable price base and transaction-level rounding. Vehicle
classification, special valuation, customs, statutory tax rounding, filings,
corporate and payroll tax, registration thresholds, and tax-credit eligibility
are outside this release. Brazil does not extrapolate fixed tax amounts to a
new sale price. No FX conversions are made.

## Scenarios

Pin a working result as the baseline, then edit the draft or select another
market. Cross-currency comparisons remain side by side. Margin target works
backward from cost and explicitly entered eligible credit; it does not promise
profit after all overhead or income tax. Export a JSON packet containing
the assumptions, reference and results, or generate a branded PDF decision
brief with the tax breakdown, baseline and sensitivity grid. The sensitivity
grid changes sale price and direct cost while holding purchase tax, eligible
credit, and rates constant. It is disabled for Brazil, where the confirmed
tax amounts would need to be recalculated.

Save up to 12 named scenarios in the local shelf per account and workspace.
Saved assumptions are stored in this browser only, not encrypted or synced.
Drafts and baselines clear when you leave the module unless saved to the shelf.

## PDF Studio

Tax briefs, invoices, quotes, business reports, HR reports, and payslips share
the document renderer. Choose A4, A3, or US Letter, portrait or landscape,
accent-line, color-banner, or ink-saver styling, and two spacing settings.
The studio remembers settings locally per account and workspace. Preview and
download use the same rendered PDF. An embedded PNG/JPEG workspace logo is
supported; other logo formats and remote logo URLs fall back to the Velora
mark. Noto Sans is bundled under the SIL Open Font License for Latin and
Cyrillic text and currency symbols; complex scripts are not verified.

## Checks

- `node --test tests/tax-workbench.test.mjs`
- `npm run build`
- With a local preview running on port 4184, run `node tests/tax-workbench-browser.cjs`
