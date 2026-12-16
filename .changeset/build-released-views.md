---
"@open-rap/compiler": patch
---

A component builds the views it releases even when its own service does not expose them, so that the applications that read them find them in its schema, and `rapt check` of the component reports their errors; a view with joins brings the views it reads into the model, instead of an empty relation in its SQL (D165).
