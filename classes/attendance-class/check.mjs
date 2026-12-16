import {load} from "./runtime.mjs";
import {checkDomain} from "./checks.mjs";
await checkDomain("attendance",await load("server/index.mjs"));
console.log("attendance: shared behaviour passed");
