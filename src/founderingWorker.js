/** Works out the sinking in the background, so the page never stalls for it. */
import { simulateFoundering } from './foundering.js';

self.onmessage = () => self.postMessage(simulateFoundering());
