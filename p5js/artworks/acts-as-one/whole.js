// The first five sections are already playing while the long word is drawn.
import { history, N } from "./score.js";
self.postMessage(history([N]));
self.close();
