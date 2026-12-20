# Freight Planner

Open **Shipments → Freight Planner** or look under **Supply chain**.
Use one pickup and delivery scope per comparison. Enter carrier quotes,
not indicative rates for an unrelated route. Drafts are in memory only.

1. Enter route, cargo, and any constraints. Cars can use a vehicle count;
   air and LCL need total gross weight and packed volume. The package
   calculator handles identical package dimensions.
2. Add quotes with carrier, reference, expiry, transit days, rates,
   minimums, fees, and a manual FX multiplier when currencies differ.
3. Confirm that the carrier accepts the cargo, dimensions, handling and
   route, and that each quote covers equivalent pickup and delivery terms.
4. Review the cheapest eligible and best-fit options and export a PDF brief.

**Cheapest eligible** minimizes modeled freight cash cost. **Best fit**
minimizes that same cost plus transit days multiplied by the optional
time value. Budget and transit limits are hard constraints. If no quote
qualifies, the comparison lists the reasons rather than picking a winner.

Ro-Ro supports per-vehicle pricing; FCL, road, and rail support quoted
equipment counts; LCL supports weight/measure pricing; air supports a
carrier-specified volumetric divisor. Flat quotes are also supported.
Bulk tanker is available for fuel; fuel container or rail/road carriage
requires explicit carrier confirmation. Defaults for LCL and air factors
are editable. Review your carrier's minimums and billing increment rules
before using the estimate. A flat quote can reflect a carrier's final
calculation when its rounding rules differ.

No carrier APIs, live rates, booking, automatic customs duties, insurance
coverage assessment or ledger writes. Figures include only entered
charges. The recommendation is bounded to the submitted quotes and their
declared terms.

References: [DHL chargeable weight](https://www.dhl.com/za-en/home/global-forwarding/freight-forwarding-education-center/calculating-chargeable-weights.html)
and [Maersk LCL terms](https://terms.maersk.com/LCL).
