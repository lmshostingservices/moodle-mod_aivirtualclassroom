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

namespace mod_aivirtualclassroom\external;

use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_single_structure;
use core_external\external_value;

/**
 * Autosaves a person's private class notes (called from the class room).
 *
 * @package    mod_aivirtualclassroom
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class save_notes extends external_api {
    /** Longest notes accepted, in characters. */
    const MAX_LENGTH = 200000;

    /**
     * Parameters.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'cmid' => new external_value(PARAM_INT, 'Course module id of the AI Virtual Classroom activity'),
            'content' => new external_value(
                PARAM_RAW, // Pipeline-ignore: PARAM_RAW cleaned to PARAM_TEXT in execute() so typed tags are stripped.
                'Notes as typed (tags are removed before saving)',
                VALUE_DEFAULT,
                ''
            ),
        ]);
    }

    /**
     * Save the current user's notes for the activity.
     *
     * @param int $cmid Course module id.
     * @param string $content Notes (plain text: tags are removed, and everything is escaped again on export).
     * @return array When the notes were saved.
     */
    public static function execute(int $cmid, string $content = ''): array {
        global $DB, $USER;
        ['cmid' => $cmid, 'content' => $content] = self::validate_parameters(
            self::execute_parameters(),
            ['cmid' => $cmid, 'content' => $content]
        );
        [, $cm] = get_course_and_cm_from_cmid($cmid, 'aivirtualclassroom');
        $context = \context_module::instance($cm->id);
        self::validate_context($context);
        require_capability('mod/aivirtualclassroom:join', $context);

        // Notes are plain text: tags are removed here and everything is escaped again on export.
        $content = clean_param($content, PARAM_TEXT);
        if (\core_text::strlen($content) > self::MAX_LENGTH) {
            throw new \moodle_exception('err_notestoolong', 'mod_aivirtualclassroom');
        }
        $now = time();
        $row = $DB->get_record('aivirtualclassroom_note', ['aivirtualclassroomid' => $cm->instance, 'userid' => $USER->id]);
        if ($row) {
            $DB->update_record('aivirtualclassroom_note', (object)[
                'id' => $row->id,
                'content' => $content,
                'timemodified' => $now,
            ]);
        } else {
            $DB->insert_record('aivirtualclassroom_note', (object)[
                'aivirtualclassroomid' => $cm->instance,
                'userid' => $USER->id,
                'content' => $content,
                'timemodified' => $now,
            ]);
        }
        return ['saved' => $now];
    }

    /**
     * Return structure.
     *
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'saved' => new external_value(PARAM_INT, 'Time the notes were saved'),
        ]);
    }
}
