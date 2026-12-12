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
use mod_aivirtualclassroom\local\meet;

/**
 * Renews the class join token while the class page is open.
 *
 * Access is checked again each time, so someone who is unenrolled or loses the teacher role gets no new token,
 * and a new token carries the person's current role.
 *
 * @package    mod_aivirtualclassroom
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class renew_token extends external_api {
    /**
     * Parameters.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'cmid' => new external_value(PARAM_INT, 'Course module id of the AI Virtual Classroom activity'),
        ]);
    }

    /**
     * Issue a fresh join token for the current user.
     *
     * @param int $cmid Course module id.
     * @return array Status (ok, access or notconfigured) and the token.
     */
    public static function execute(int $cmid): array {
        global $DB, $USER, $PAGE;
        ['cmid' => $cmid] = self::validate_parameters(self::execute_parameters(), ['cmid' => $cmid]);

        try {
            [$course, $cm] = get_course_and_cm_from_cmid($cmid, 'aivirtualclassroom');
            $context = \context_module::instance($cm->id);
            self::validate_context($context);
            require_capability('mod/aivirtualclassroom:join', $context);
            $instance = $DB->get_record('aivirtualclassroom', ['id' => $cm->instance], '*', MUST_EXIST);
        } catch (\moodle_exception $e) {
            // Unenrolled, activity hidden or deleted, or no longer allowed to join.
            return ['status' => 'access', 'token' => ''];
        }
        \core\session\manager::write_close();
        if (!meet::is_configured()) {
            return ['status' => 'notconfigured', 'token' => ''];
        }

        $ismod = has_capability('mod/aivirtualclassroom:moderate', $context);
        $picurl = meet::avatar_url($USER->id);
        if (!$picurl) {
            $pic = new \user_picture($USER);
            $pic->size = 100;
            $picurl = $pic->get_url($PAGE)->out(false);
        }
        $token = meet::join_token(
            $cm,
            $context,
            $USER,
            $picurl,
            $instance->videopolicy,
            null,
            !$ismod && (int)$instance->waitingroom === 2,
            (string)$instance->keyterms,
            format_string($course->fullname)
        );
        return ['status' => 'ok', 'token' => $token];
    }

    /**
     * Return structure.
     *
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'status' => new external_value(PARAM_ALPHA, 'ok, access (no longer allowed to join) or notconfigured'),
            'token' => new external_value(
                PARAM_RAW, // Pipeline-ignore: PARAM_RAW signed token returned to the browser, never stored.
                'Signed join token, empty unless status is ok'
            ),
        ]);
    }
}
