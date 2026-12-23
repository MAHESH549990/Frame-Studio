# Gallery downloads

Choose a block to export all its sites, or select a site within that block. Both buttons include all activities. The filtered ZIP button respects the activity filter as well.

Each archive contains labelled planning copies under Photos and one row per included photo in Excel/Photo-register.xlsx. ZIP_OUTPUT_PATH identifies the exact image. Use Show unmatched records to check for missing uploads.

For audit dates and conversion details, mount the private RWHS_Conversion_Audit_Report.xlsx outside the repository and set GALLERY_AUDIT_XLSX to its absolute path before starting the service. Restart after replacing the file. The service checks the Audit_Report headers and unique record IDs at startup. It only imports audit details when the ID, block, site and activity agree. Without this setting the register still lists gallery metadata and paths. Keep the workbook out of version control.
