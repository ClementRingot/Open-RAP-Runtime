---
"@open-rap/runtime": patch
"@open-rap/compiler": patch
"@open-rap/cli": patch
---

Stopping the server no longer hangs when a client stops reading a response: the requests in
progress get 2 s to finish, then the remaining connections are cut; `rapt dev` kills a server
that still does not stop after 10 s instead of waiting forever before a rebuild.
