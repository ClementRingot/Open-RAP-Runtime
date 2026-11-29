---
"@open-rap/cli": minor
---

Unique ABAP user names (D114): an identifier of the identity provider longer than 12 characters, or whose name is taken, gets a generated name `CB…` as on SAP BTP, kept in `rapt_abap_user`, instead of being cut to 12 characters (two users could share `sy-uname`, `CreatedBy` and `aspect user`).
