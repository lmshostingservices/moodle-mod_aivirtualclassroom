<?php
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

namespace mod_aivirtualclassroom\task;

use mod_aivirtualclassroom\local\meet;

/**
 * Retry deleting recordings from storage that could not be deleted at the time (service unreachable).
 * Moodle runs a failed ad hoc task again later with a growing delay, so this keeps trying for a while.
 *
 * @package    mod_aivirtualclassroom
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class delete_remote_recordings extends \core\task\adhoc_task {
    /**
     * Run the task.
     */
    public function execute() {
        $keys = array_values(array_filter(array_map('strval', (array)($this->get_custom_data()->keys ?? []))));
        if (!$keys) {
            return;
        }
        if (!meet::is_configured()) {
            throw new \moodle_exception('notconfigured', 'mod_aivirtualclassroom');
        }
        $left = [];
        foreach ($keys as $key) {
            if (!meet::delete_remote($key)) {
                $left[] = $key;
            }
        }
        if ($left) {
            // Keep only what is still there for the next attempt.
            $this->set_custom_data(['keys' => $left]);
            throw new \moodle_exception('recordingdeletefailed', 'mod_aivirtualclassroom', '', count($left));
        }
    }
}
