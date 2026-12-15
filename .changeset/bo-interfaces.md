---
"@open-rap/model": minor
"@open-rap/compiler": minor
---

BO interfaces: a BDEF `interface;` over projection views with `provider contract transactional_interface` uses the operations, actions and associations of a business object; `READ ENTITIES` and `MODIFY ENTITIES` on it run that business object with all its checks, in the LUW of the caller, and refuse what the interface does not use and `IN LOCAL MODE` (ABP006, BDEF026, D160 step 1).
