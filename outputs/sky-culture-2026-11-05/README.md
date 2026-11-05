# Sky-culture research database

Updated 2026-11-05 (Asia/Dhaka) for Asshifa and the SphereX team.

**48 entries, 17 references, 124 sky links and 48 review records.** This update adds 36 entries and 110 links from [Stellarium/stellarium-skycultures](https://github.com/Stellarium/stellarium-skycultures). All original field values in the first 12 entries, 14 links, 10 sources and 12 reviews are preserved. A neutral display-name column was appended to Entries.

| Representation | Existing | Added | Total |
| --- | ---: | ---: | ---: |
| Māori: Te Papa/Rangi Matamua and separate Stellarium presentation | 6 | 16 | 22 |
| Hawaiian: PVS presentation | 6 | 0 | 6 |
| Indian Vedic: Stellarium presentation | 0 | 11 | 11 |
| Norse: tentative Stellarium reconstruction | 0 | 9 | 9 |
| Total | 12 | 36 | 48 |

These are source-specific presentations, not comprehensive or universally accepted descriptions of the named cultures.

## Files

- **sky-culture-flat.csv** is the easiest starting point: one row per entry with display name, sources, sky identifiers, attribution, uncertainty and review/sharing status.
- **sky-culture-research.xlsx** preserves the four-sheet workbook: Entries, Sources, Sky links and Review log. Tables and filters extend to the new rows. Entries adds source_display_name at the right; existing columns retain their order.
- **research-csv/** contains four linked UTF-8 CSVs with BOM, quoted fields and CRLF line endings. Read with a CSV parser. Dates use YYYY-MM-DD.
- **research-data.json** holds the same linked records. Empty coordinate fields are null in JSON and blank in CSV/Excel, never zero.
- **shareable-csv/** contains headers only. No entry is cleared for public release.
- **provenance/** contains the three consulted JSON extractions, a hash/retrieval manifest and a per-entry extraction map. These are research provenance materials, not a public upstream mirror.
- **OPEN-QUESTIONS.md** and **validation-report.json** record remaining work and completed structural checks.

## Field meanings and joins

Entries.entry_id joins to Sky links.entry_id and Review log.entry_id. Several cultural entries may refer to the same star, and one asterism may have several links. Semicolon-separated source IDs join to Sources.source_id. Follow both the cultural and catalog citations: a catalog identity alone cannot establish a cultural association.

**source_display_name** is a neutral preferred label retained from the source; it is not a translation or a claim about original orthography. **cultural_name_original** is blank when original/native orthography is not established. Stellarium's **pronounce** values go into **transliteration**, explicitly identified as source-provided romanizations. Values in its **english** field are treated as display labels, not automatically English translations: four Māori figure labels are kept only in source_display_name. Indian English glosses and source spellings are retained as supplied, without silently correcting Sanskrit forms. Norse names follow its description table where present, without claiming independent linguistic validation. A blank translation means not established.

Each entry records community/presentation, language, type, cultural interpretation, exact source locator, variants, uncertainty, attribution and sharing status. Sources record credits, date limitations, dependencies, reuse terms and cultural restrictions separately. Sky links distinguish the relationship and mapping quality from scientific coordinate fields. Review log records actual reviewer identity, checks, unresolved issues and release decision. No human has been credited with work they have not done.

## Stellarium extraction method

The imported collections are maori, indian and norse. S011 documents the repository schema; S012–S017 cite each collection's index and description. Entry evidence includes exact JSON pointers and upstream IDs. Names, credits, license declarations and limitations were read from those files. Earlier works in their bibliographies were not treated as separately inspected references.

Numeric **lines** values are Hipparcos identifiers under the documented format. For a drawing, the import emits one link per unique line vertex; repeated closing vertices are removed. Illustration anchors are excluded. A vertex set does not establish complete historical membership, IAU boundaries or a full lunar-mansion region. Single-point drawings with repeated identical endpoints yield one star link. No coordinates, physical component identifications or images are inferred.

For new records, **exact** means an explicit repository name–HIP pairing, not cultural consensus or independent catalog verification. Drawings and tentative Norse associations are marked approximate. New links leave catalog_source_ids blank because their catalog identities have not been independently cross-matched. Their verification date records the source check, not an astrometric measurement.

Revision-specific culture URLs could not be retrieved. Therefore these are **web-rendered master-branch extractions with local SHA-256 hashes**, not commit-pinned files or proof of current upstream HEAD. The manifest states this explicitly. Hashes reproduce the captured extraction, not the repository's Git blobs.

## Evidence and review status

The original 12 entries remain **verified against cited sources**, with their earlier caveats. The 36 additions remain **needs clarification**: a separate Codex source_audit agent checked the JSON pointers, name fields, 110 HIP links, extraction hashes, author/license notes and holds, but original literature and independent astronomical catalog verification are outstanding. Both audits are AI checks. Human/team and community review have not occurred; no endorsement is implied. The source audit caught and corrected four Māori display labels initially treated as translations.

Māori collection documentation says four constellations while its index defines six; both facts remain visible. The Norse index is classified incomplete and its description treats reconstructions as tentative. Source descriptions are not independent corroboration of their accompanying indexes. PVS, Te Papa and Stellarium variants are not silently merged. Existing five individual Māori whetū retain cluster-containment links only. Makali‘i retains its reported alternative identification. The original Puana and Ka Hei-hei o na Keiki modern-name qualifications remain.

## Sharing and next steps

**All 48 entries are research-only and on hold for public redistribution.** Original Te Papa/Huia and PVS reuse questions remain. The three Stellarium descriptions state **CC BY-SA without a version**. The dataset records that declaration exactly, retains author credits, identifies the extraction/adaptation and does not invent a license version or substitute the repository software license. Clarify the applicable terms and intended use before release. A copyright license does not independently establish cultural consent. No TK Labels were assigned; retain any community-issued conditions if later identified.

Asshifa is the intended coordinator. Have a human reviewer check source passages and fill the human review fields. For the additions, check original cultural references and HIP catalog identities, preserve variants and resolve access/reuse questions. No outreach, app integration, publication or deployment occurred. If a custodian requests removal, stop distribution, remove affected content from every delivered format and retain only an appropriate administrative record. Do not treat a non-response as consent.

Validation checks cover baseline preservation, unique IDs, joins, names and citations, JSON pointers, vertex sets, hashes, explicit clarification/hold states, Unicode, dates, table/filter extension and exported workbook/CSV agreement. All changed worksheets were rendered and visually checked. Source pages were opened during research; URL syntax and recorded evidence are checked, not future website availability. No automated check can establish cultural consent.
