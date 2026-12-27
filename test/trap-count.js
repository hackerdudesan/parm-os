'use strict';
/*
 * Implemented-trap count, derived from the source definitions.
 *
 * User instruction 2026-12-25: the hard-coded trap-count pins
 * (duplicated in 55 test files) kept failing whenever a trap was
 * implemented and one pin was missed. The expected count is now
 * computed once, here, from the unique `T[0x....] =` handler
 * definitions in parmos.js, so implementing a trap needs no test
 * pin updates. The check stays meaningful: it fails if a defined
 * handler is not registered at runtime, or if two definitions
 * share one trap number (the later would silently overwrite the
 * earlier, making the runtime count smaller than the definition
 * count).
 */
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'parmos.js'), 'utf8');
const definitions = src.match(/\bT\[0x[0-9A-Fa-f]+\]\s*=/g) || [];
const unique = new Set(definitions.map((d) => d.match(/0x[0-9A-Fa-f]+/)[0].toLowerCase()));
if (unique.size !== definitions.length) {
  throw new Error('duplicate trap definitions in parmos.js: ' +
    definitions.length + ' definitions, ' + unique.size + ' unique trap numbers');
}
const EXPECTED_TRAP_COUNT = unique.size;

function implementedTrapCount(palm) {
  return Object.keys(palm.traps).filter((k) => typeof palm.traps[k] === 'function').length;
}

module.exports = { EXPECTED_TRAP_COUNT, implementedTrapCount };
