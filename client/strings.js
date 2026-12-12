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
 * Interface text for the meeting room, from the plugin's Moodle language file (lang/en/aivirtualclassroom.php,
 * strings named js_*). Moodle passes them to the page in AIVC_CONFIG.strings in the user's language.
 *
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
const STR = (window.AIVC_CONFIG && window.AIVC_CONFIG.strings) || {};

/**
 * A language string, with {$a} or {$a->name} filled in like Moodle's get_string().
 *
 * @param {string} key String name (without the component).
 * @param {*} [a] Value for {$a}, or an object for {$a->name}.
 * @returns {string}
 */
export function T(key, a) {
  let s = Object.prototype.hasOwnProperty.call(STR, key) ? String(STR[key]) : key;
  if (a !== undefined && a !== null) {
    if (typeof a === 'object') {
      s = s.replace(/\{\$a->(\w+)\}/g, (m, k) => (a[k] === undefined || a[k] === null ? m : String(a[k])));
    } else {
      s = s.split('{$a}').join(String(a));
    }
  }
  return s;
}
