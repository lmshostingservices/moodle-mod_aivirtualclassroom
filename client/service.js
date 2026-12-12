// This file is part of Moodle - https://moodle.org/
//
// Moodle is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Moodle is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <https://www.gnu.org/licenses/>.

/**
 * Calls the plugin's Moodle External Services (db/services.php) from the class room.
 *
 * The class room is a full-screen ES module app without Moodle's page chrome or RequireJS loader, so it cannot
 * load core/ajax. This sends exactly the request core/ajax sends: a JSON-RPC batch to Moodle's
 * lib/ajax/service.php with the session key, and returns the result or throws the exception Moodle reports.
 *
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

/**
 * Call one External Service function as the signed-in Moodle user.
 *
 * @param {string} methodname Function name from db/services.php, e.g. mod_aivirtualclassroom_save_notes.
 * @param {Object} args Arguments for the function.
 * @returns {Promise<*>} The function's return value.
 */
export async function callService(methodname, args) {
  const C = window.AIVC_CONFIG || {};
  if (!C.serviceUrl || !C.sesskey) {
    const err = new Error('servicerequireslogin');
    err.errorcode = 'servicerequireslogin';
    throw err;
  }
  const url = C.serviceUrl + '?sesskey=' + encodeURIComponent(C.sesskey) + '&info=' + encodeURIComponent(methodname);
  const r = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([{ index: 0, methodname, args }]),
  });
  const j = await r.json().catch(() => null);
  const res = Array.isArray(j) ? j[0] : j;
  if (!r.ok || !res || res.error) {
    const ex = (res && res.exception) || res || {};
    const err = new Error(ex.message || ex.error || 'Request failed');
    err.errorcode = ex.errorcode || '';
    throw err;
  }
  return res.data;
}
