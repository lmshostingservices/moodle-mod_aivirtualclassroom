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

/**
 * Renews the class join token while the class page is open. Access is checked again each time, so someone who is
 * unenrolled or loses the teacher role gets no new token (and the new token carries their current role).
 *
 * @package    mod_aivirtualclassroom
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

use mod_aivirtualclassroom\local\meet;

define('AJAX_SCRIPT', true);
require(__DIR__ . '/../../config.php');

$id = required_param('id', PARAM_INT);

$out = function (array $data, int $code = 200) {
    http_response_code($code);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    echo json_encode($data);
    exit;
};

// A lapsed login is not a loss of access: answer 401 so the class carries on and tries again later.
if (!isloggedin() || isguestuser() || !confirm_sesskey()) {
    $out(['error' => 'login'], 401);
}
try {
    [$course, $cm] = get_course_and_cm_from_cmid($id, 'aivirtualclassroom');
    $aivirtualclassroom = $DB->get_record('aivirtualclassroom', ['id' => $cm->instance], '*', MUST_EXIST);
    require_login($course, false, $cm, false, true);
    $context = context_module::instance($cm->id);
    require_capability('mod/aivirtualclassroom:join', $context);
} catch (\Throwable $e) {
    // Unenrolled, activity hidden or deleted, or no longer allowed to join.
    $out(['error' => 'access'], 403);
}
\core\session\manager::write_close();
if (!meet::is_configured()) {
    $out(['error' => 'notconfigured'], 503);
}

$ismod = has_capability('mod/aivirtualclassroom:moderate', $context);
$picurl = meet::avatar_url($USER->id);
if (!$picurl) {
    $pic = new user_picture($USER);
    $pic->size = 100;
    $picurl = $pic->get_url($PAGE)->out(false);
}
$out(['token' => meet::join_token(
    $cm,
    $context,
    $USER,
    $picurl,
    $aivirtualclassroom->videopolicy,
    null,
    !$ismod && (int)$aivirtualclassroom->waitingroom === 2,
    (string)$aivirtualclassroom->keyterms,
    format_string($course->fullname)
)]);
