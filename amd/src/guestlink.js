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
 * Copy buttons for the guest invite link on the activity page.
 *
 * @module     mod_aivirtualclassroom/guestlink
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

import {getString} from 'core/str';

/**
 * Copy text through a hidden text area.
 *
 * @param {string} text
 * @returns {Promise}
 */
const fallbackCopy = (text) => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return Promise.resolve();
};

/**
 * Copy text, with a fallback for browsers without the Clipboard API (or pages not served over HTTPS).
 *
 * @param {string} text
 * @returns {Promise}
 */
const copyText = (text) => {
    if (navigator.clipboard && window.isSecureContext) {
        return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    }
    return fallbackCopy(text);
};

/**
 * Show "Copied" on the button for two seconds.
 *
 * @param {HTMLElement} button
 * @param {string} copied The "Copied" text.
 */
const showCopied = (button, copied) => {
    const label = button.querySelector('span');
    const cls = button.classList.contains('btn-primary') ? 'btn-primary' : 'btn-outline-primary';
    label.textContent = copied;
    button.classList.replace(cls, 'btn-success');
    setTimeout(() => {
        label.textContent = button.dataset.label;
        button.classList.replace('btn-success', cls);
    }, 2000);
};

/**
 * Set up the guest link copy buttons.
 */
export const init = () => {
    const region = document.querySelector('[data-region="aivirtualclassroom-guestlink"]');
    if (!region) {
        return;
    }
    const input = region.querySelector('input[data-action="selectall"]');
    input.addEventListener('click', () => input.select());
    region.querySelectorAll('button[data-action="copy"]').forEach((button) => {
        button.addEventListener('click', async() => {
            const text = button.dataset.copy === 'invite' ? button.dataset.invite : input.value;
            const copied = await getString('copied', 'mod_aivirtualclassroom');
            await copyText(text);
            showCopied(button, copied);
        });
    });
};
