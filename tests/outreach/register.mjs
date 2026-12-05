// Lets node run the .ts files directly: relative imports without an extension (as the app writes them) get ".ts" added.
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
