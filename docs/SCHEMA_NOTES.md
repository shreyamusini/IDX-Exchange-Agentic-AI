# Schema annotation: field-usage notes

Which columns of the two MLS tables the assistant uses, what they mean, which skill uses them, and the data quirks found along the way. Full field definitions (from the Trestle metadata) are in `skills/rag-assistant/docs/schema_reference.md`, which the RAG assistant also answers from.

| Table | What a row is | Used for |
|---|---|---|
| `rets_property` | One listing, as exported from the MLS (`L_` and `LM_` columns are the MLS's own field names) | Active listings: search, semantic search, recommendations, listing alerts, active inventory |
| `california_sold` | One closed sale (RESO-style column names) | Sold comps, market analytics, comparable sales for price checks |

The two tables share no listing ID. They are matched on **city** (`L_City` = `City`) and **property type** (`L_Type_` = `PropertySubType`, both using `SingleFamilyResidence`, `Condominium`, `Townhouse`).

---

## rets_property (active listings)

Every query filters `L_Status = 'Active'`.

| Column | Meaning | How it's used | Skills |
|---|---|---|---|
| `L_ListingID` | Internal listing ID | Primary key: sessions remember listings by it; embeddings are keyed by it; stable sort tie-breaker | all |
| `L_DisplayId` | MLS number shown to agents | "MLS# 1179422070" on cards; users can ask for a listing by it | mls-integration, recommendations, email-agent |
| `L_Address`, `L_City`, `L_Zip` | Street address, city, ZIP | City filter (`L_City = ?`); address lookup for "homes like 350 S Fairway Dr"; card title | all |
| `L_SystemPrice` | List price | Budget filter (`<= ?`), sort order, recommendation price score, ±50% candidate range, price check | mls-integration, recommendations, semantic-search |
| `L_Keyword2` | Bedrooms (the name doesn't say so) | "3 beds" filter (`>= ?`), bed score in recommendations | mls-integration, recommendations, semantic-search |
| `LM_Dec_3` | Bathrooms, as a decimal (e.g. 2.5) | Baths filter; shown with `float()`/`:g` so 2.0 prints as "2" | mls-integration, semantic-search |
| `LM_Int2_3` | Living area in square feet | Size filter; size score; ±20% comp range; $/sqft for price checks | mls-integration, recommendations |
| `L_Type_` | Property subtype | Type filter (condo, townhome, single family); recommendations only compare the same type | mls-integration, recommendations |
| `L_Status` | Listing status | Always `Active` for "for sale" results | all |
| `L_Remarks` | The agent's description | **Embedded** with OpenAI `text-embedding-3-small` (with type, city, beds, baths, size, year, and price) for semantic search and the 40-point description score | semantic-search, recommendations |
| `L_Photos` | JSON array of photo URLs | Up to 3 photos in the property-summary email; only plain `http(s)` links are used | email-agent |
| `PhotoCount` | Number of photos | "📸 28 photos" on cards | mls-integration |
| `ListingContractDate` | Date the listing went live | Listing alerts: only listings after the saved search's last alert | email-agent |
| `YearBuilt` | Year built | Shown on cards; part of the embedded text | mls-integration, semantic-search |
| `DaysOnMarket` | Days listed | Shown on cards | mls-integration |
| `AssociationFee` | Monthly HOA fee | "No HOA" / max HOA filter; `NULL` counts as no fee | mls-integration |
| `PoolPrivateYN`, `ViewYN`, `FireplaceYN` | Feature flags | Pool and view filters; "✨ Pool · View" on cards | mls-integration |
| `LA1_UserFirstName`, `LA1_UserLastName`, `LO1_OrganizationName` | Listing agent and office | Shown on cards | mls-integration |

## california_sold (closed sales)

Every query filters `PropertyType = 'Residential'`; market stats also require `ClosePrice > 0` and `LivingArea > 0`.

| Column | Meaning | How it's used | Skills |
|---|---|---|---|
| `ListingKey` | Sale record ID | Stable sort tie-breaker | mls-integration, email-agent |
| `UnparsedAddress`, `City`, `PostalCode` | Address, city, ZIP (ZIP stats are skipped with a clear message if the column is missing) | City (and ZIP) filters; comp addresses in emails; the list of known cities, so "the Pasadena report" works without "in" | market-analytics, mls-integration, recommendations, email-agent |
| `CloseDate` | Date the sale closed | Time windows (last 12 months, last 6 complete months), monthly trend buckets, "newest first" | all three |
| `ClosePrice` | Final sale price | Median/average price, $/sqft, sale-to-list, comp prices | market-analytics, recommendations, mls-integration |
| `ListPrice` | Last list price before the sale | Sale-to-list (`ClosePrice / ListPrice`) | market-analytics, mls-integration |
| `OriginalListPrice` | First list price | Shown on sold-comp cards | mls-integration |
| `LivingArea` | Square feet | $/sqft; ±20% size range for comps | market-analytics, recommendations, email-agent |
| `DaysOnMarket` | Days until it sold | Median days on market; "homes sell fast" signal | market-analytics, mls-integration |
| `BedroomsTotal`, `BathroomsTotalInteger` | Beds, whole baths | Sold-comp filters; comp table in emails | mls-integration, email-agent |
| `PropertyType` | Top-level type | Always `Residential` (excludes land, commercial, rentals) | all |
| `PropertySubType` | Condo, townhouse, single family | Type filter; comps only use the same subtype as the listing | market-analytics, recommendations, mls-integration |
| `YearBuilt`, `ListAgentFullName`, `ListOfficeName`, `BuyerOfficeName` | Details | Shown on sold-comp cards | mls-integration |

---

## Derived numbers

| Number | Formula | Notes |
|---|---|---|
| Median sale price | Middle `ClosePrice` per period | MySQL has no `MEDIAN()`, so window functions (`ROW_NUMBER()` and counts) pick the middle row(s) |
| Price per sq ft | `ClosePrice / LivingArea` | Median and average |
| Sale-to-list (list-to-close) | `ClosePrice / ListPrice` | Only ratios between 0.5 and 1.5 count, so data-entry errors don't skew it; the RAG prompt treats both names as the same thing |
| Months of supply | Active listings (`rets_property`) ÷ average monthly sales (`california_sold`) | Under 3 months is tight (sellers), over 6 favors buyers, in between is balanced |
| Price check | Listing price vs. comps' average $/sqft × the listing's sqft | Comps: same city and subtype, ±20% size, last 6 complete months. Within ±5% is "in line"; under 3 comps is marked low confidence |
| Recommendation score | 60 structured (price 20 / beds 15 / city 15 / size 10) + 40 × cosine similarity of the embeddings | Without an embedding, only the structured part counts |

---

## Data quirks and how the code handles them

| Quirk | Effect | Fix (in code; the data itself is never changed) |
|---|---|---|
| Some `california_sold.CloseDate` values are in the future (2028, 2030, 2072) | They stretched the "latest month" and broke the market windows | Every date range requires `CloseDate <= CURDATE()` |
| The sold data covers about March–September 2026 and ends Sep 17, 2026 | No year-over-year comparison is possible; "last 12 months" has only 5–6 months | Windows use complete months inside the data's real range; reports say when there's no prior year instead of showing empty changes |
| Partial months | The current month would look like a slump | Monthly trends only use complete months |
| `PoolPrivateYN` (and other flags) store `1`/`NULL`, elsewhere `"True"`, `"Y"`, `"Yes"` | "No pool" can't be `= 0` | "Yes" is `= 1`; "no" is `IS NULL OR = 0`; cards read every yes/no format |
| Cryptic `rets_property` names (`L_Keyword2` = beds, `LM_Dec_3` = baths, `LM_Int2_3` = sqft) | Easy to query the wrong column | One shared column list (`ACTIVE_COLUMNS`) aliases them as `beds`, `baths`, `sqft` |
| `LM_Dec_3` comes back as a `Decimal` | Baths printed as "2.0" | Converted with `float()` and printed with `:g` |
| `ClosePrice`, `ListPrice`, or `LivingArea` of 0 | Divide-by-zero, $0 medians | Filtered out (`> 0`) for stats and comps |
| Negative or missing `DaysOnMarket` | Skewed medians | Negative values are treated as missing; medians count only real values |
| Future dates (seen in `CloseDate`) could also appear in `ListingContractDate` | An alert could keep showing the same "new" listing | Alerts also require `ListingContractDate <= CURDATE()` |
| No shared ID between the tables | Can't join a listing to its own sale | Matched by city and subtype instead |
| Areas missing from `rets_property` | "0 active listings" would look like an empty market | Inventory reports "not covered" when the table has no rows for the area |

## Safety

- Every user value is a `?` placeholder; column names, sort order, and `LIMIT` come only from code. A test sends an injection attempt as a city and checks it's treated as plain text.
- The skills only read from the database, so `skills/.env` should use a read-only MySQL user.
- Result sizes are capped: 25 per search page, 50 rows for any email query, 10 listings per alert, 5 comps and 5 recommendations per email.
