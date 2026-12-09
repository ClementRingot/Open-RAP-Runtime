/**
 * The change documents variant of the fixture (D119), shared by the tests of the change documents
 * and of the change history (D146): `changedocuments master ( ZRT_TRAVEL_CD )` on Travel,
 * `changedocuments dependent by _Travel` on Booking, and the function changeDocs that reads them
 * back with cl_chdo_read_tools.
 */

import { variantChanges } from "./helpers.js";

/** The variant `changedocs` of fixtures/variants.json, also imported on the SAP BTP trial (round 3). */
export function changeDocumentsVariant(): Record<string, string | ((content: string) => string)> {
  return variantChanges("changedocs");
}
