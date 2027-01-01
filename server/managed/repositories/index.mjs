import { identityRepositories } from "./identity.mjs";
import { contentRepositories } from "./content.mjs";
import { catalogRepositories } from "./catalog.mjs";
import { platformRepositories } from "./platform.mjs";
import { readModelRepositories } from "./read-models.mjs";
import { movePreviewRepositories } from "./move-previews.mjs";
import { importRepositories } from "./imports.mjs";
import { restoreRepositories } from "./restores.mjs";
import { restoreHistoryRepositories } from "./restore-history.mjs";
import { operatorExportRepositories } from "./operator-exports.mjs";
import { administrationRepositories } from "./administration.mjs";
import { apiKeyRepositories } from "./api-keys.mjs";
import { hostedCatalogRepositories } from "./hosted-catalog.mjs";
import { profileRepositories } from "./profiles.mjs";
import { starterContentRepositories } from "./starter-content.mjs";
import { assetUploadRepositories } from "./asset-uploads.mjs";
import { documentMediaRepositories } from "./document-media.mjs";
import { documentBlockRepositories } from "./document-blocks.mjs";
import { designChangeRepositories } from "./design-changes.mjs";
import { folderPublicationRepositories } from "./folder-publications.mjs";
import { heldDirectoryTokenRepositories } from "./held-directory-tokens.mjs";
import { commentRepositories } from "./comments.mjs";
import { presentationTemplateRepositories } from "./story-templates.mjs";
import { designRecordRepositories } from "./design-records.mjs";
import { folderDesignSystemRepositories } from "./folder-design-systems.mjs";
import { searchTextRepositories } from "./search-text.mjs";
import { projectRepositories } from "./projects.mjs";
import { feedbackRepositories } from "./feedback.mjs";
import { announcementRepositories } from "./announcements.mjs";
import { homeAnnouncementRepositories } from "./home-announcements.mjs";
import { tagRepositories } from "./tags.mjs";
import { themeArtworkRepositories } from "./theme-artwork.mjs";
import { themeFontRepositories } from "./theme-fonts.mjs";
import { designSampleRepositories } from "./design-samples.mjs";
import { designTransferRepositories } from "./design-transfers.mjs";
import { importSourceRepositories } from "./import-sources.mjs";
import { fileImportJobRepositories } from "./file-import-jobs.mjs";
import { tableImportLinkRepositories } from "./table-import-links.mjs";
import { tableImportRepositories } from "./table-imports.mjs";
import { scheduledJobRepositories } from "./scheduled-jobs.mjs";
import { setupRepositories } from "./setup.mjs";
import { emailRequestKeyRepositories } from "./email-request-keys.mjs";
import { chartConversionRepositories } from "./chart-conversions.mjs";
import { whiteboardMergeRepositories } from "./whiteboard-merges.mjs";
import { provisioningTokenRepositories } from "./provisioning-tokens.mjs";
import { directoryBlockRepositories } from "./directory-blocks.mjs";
import { brandSettingsRepositories } from "./brand-settings.mjs";
export function attachRepositories(tx) {
  Object.assign(
    tx,
    identityRepositories(tx),
    contentRepositories(tx),
    platformRepositories(tx),
    catalogRepositories(tx),
    readModelRepositories(tx),
    movePreviewRepositories(tx),
    importRepositories(tx),
    restoreRepositories(tx),
    restoreHistoryRepositories(tx),
    operatorExportRepositories(tx),
    administrationRepositories(tx),
    apiKeyRepositories(tx),
    hostedCatalogRepositories(tx),
    profileRepositories(tx),
    starterContentRepositories(tx),
    assetUploadRepositories(tx),
    documentMediaRepositories(tx),
    documentBlockRepositories(tx),
    designChangeRepositories(tx),
    folderPublicationRepositories(tx),
    heldDirectoryTokenRepositories(tx),
    commentRepositories(tx),
    presentationTemplateRepositories(tx),
    designRecordRepositories(tx),
    folderDesignSystemRepositories(tx),
    searchTextRepositories(tx),
    projectRepositories(tx),
    feedbackRepositories(tx),
    announcementRepositories(tx),
    homeAnnouncementRepositories(tx),
    tagRepositories(tx),
    themeArtworkRepositories(tx),
    themeFontRepositories(tx),
    designTransferRepositories(tx),
    designSampleRepositories(tx),
    importSourceRepositories(tx),
    fileImportJobRepositories(tx),
    tableImportRepositories(tx),
    tableImportLinkRepositories(tx),
    scheduledJobRepositories(tx),
    setupRepositories(tx),
    emailRequestKeyRepositories(tx),
    chartConversionRepositories(tx),
    whiteboardMergeRepositories(tx),
    provisioningTokenRepositories(tx),
    directoryBlockRepositories(tx),
    brandSettingsRepositories(tx),
  );
  return tx;
}
