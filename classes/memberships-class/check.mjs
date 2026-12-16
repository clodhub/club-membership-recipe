import {load} from "./runtime.mjs";
import {checkDomain} from "./checks.mjs";
await checkDomain("memberships",await load("server/index.mjs"));
console.log("memberships: shared behaviour passed");
