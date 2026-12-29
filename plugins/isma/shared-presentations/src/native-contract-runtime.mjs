// Load the shared CommonJS contract in Node and the desktop runtime.
import {createRequire} from 'node:module';

export default createRequire(import.meta.url)('./native-contract.cjs');
