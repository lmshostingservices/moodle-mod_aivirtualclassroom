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
 * Guest invite link: people without a Moodle account enter their name and join.
 * Guests never become moderators and their attendance is not stored in Moodle.
 *
 * @package    mod_aivirtualclassroom
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

// phpcs:disable moodle.Files.RequireLogin.Missing -- access is granted by the secret invite key.
// Public on purpose: external guests have no Moodle account, so there is no require_login().
// Access needs the activity's secret guest key (k), guests must be enabled on the activity, the course and
// activity must be visible with no access restriction that would keep anyone out, and a scheduled class must be
// open (from 15 minutes before the start until an hour after the end). The guest gets a short-lived token with
// the guest role only, renewed here (refresh=1) while the link stays valid.
define('NO_MOODLE_COOKIES', true);

require(__DIR__ . '/../../config.php');

use mod_aivirtualclassroom\local\meet;

$id = required_param('id', PARAM_INT);
$key = required_param('k', PARAM_ALPHANUM);
$name = trim(optional_param('name', '', PARAM_TEXT));
$refresh = optional_param('refresh', 0, PARAM_BOOL);

$cm = get_coursemodule_from_id('aivirtualclassroom', $id, 0, false, MUST_EXIST);
$course = get_course($cm->course);
$cminfo = get_fast_modinfo($course)->get_cm($cm->id);
$aivirtualclassroom = $DB->get_record('aivirtualclassroom', ['id' => $cm->instance], '*', MUST_EXIST);
$context = context_module::instance($cm->id);
$keyok = !empty($aivirtualclassroom->guestkey) && hash_equals((string)$aivirtualclassroom->guestkey, $key);
$blocked = $keyok ? meet::guest_block_reason($aivirtualclassroom, $cminfo, $course) : 'guestlinkinvalid';

/**
 * The guest's name as shown in class: what they typed, with "(Guest)" added so nobody can pass as staff.
 *
 * @param string $typed
 * @return string
 */
function aivirtualclassroom_guest_name(string $typed): string {
    $suffix = ' (' . get_string('guest') . ')';
    $typed = trim($typed);
    while (
        core_text::strlen($typed) > core_text::strlen($suffix) &&
            core_text::substr($typed, -core_text::strlen($suffix)) === $suffix
    ) {
        $typed = trim(core_text::substr($typed, 0, -core_text::strlen($suffix)));
    }
    return core_text::substr($typed, 0, 60) . $suffix;
}

/**
 * A guest join token for this activity.
 *
 * @param stdClass $cm
 * @param context_module $context
 * @param stdClass $instance
 * @param stdClass $course
 * @param stdClass $guest Object with id and name.
 * @return string
 */
function aivirtualclassroom_guest_token(
    $cm,
    context_module $context,
    stdClass $instance,
    stdClass $course,
    stdClass $guest
): string {
    return meet::join_token(
        $cm,
        $context,
        $guest,
        '',
        $instance->videopolicy,
        'guest',
        (int)$instance->waitingroom >= 1,
        (string)$instance->keyterms,
        format_string($course->fullname)
    );
}

// Token renewal from the class page (POST, no Moodle session): only while the link is still valid.
if ($refresh) {
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    $uid = optional_param('uid', '', PARAM_ALPHANUMEXT);
    if ($blocked !== null || !meet::is_configured() || !preg_match('~^g-[A-Za-z0-9]{12}$~', $uid)) {
        http_response_code(403);
        echo json_encode(['error' => 'access']);
        die;
    }
    $guest = (object)['id' => $uid, 'name' => aivirtualclassroom_guest_name(optional_param('name', '', PARAM_TEXT))];
    echo json_encode(['token' => aivirtualclassroom_guest_token($cm, $context, $aivirtualclassroom, $course, $guest)]);
    die;
}

if (!$keyok || $blocked === 'guestlinkinvalid' || !meet::is_configured()) {
    throw new moodle_exception('guestlinkinvalid', 'mod_aivirtualclassroom');
}

$url = new moodle_url('/mod/aivirtualclassroom/guest.php', ['id' => $cm->id, 'k' => $key]);
$PAGE->set_url($url);
$PAGE->set_context($context);
$PAGE->set_pagelayout('popup');
$PAGE->set_title(format_string($aivirtualclassroom->name));

// Joining is a plain GET, like opening the invite link: it changes nothing in Moodle and only issues a
// short-lived guest token, so there is no form submission to protect (and no session for a sesskey).
if ($name !== '' && $blocked === null) {
    $guest = (object)['id' => 'g-' . random_string(12), 'name' => aivirtualclassroom_guest_name($name)];
    $config = [
        'worker' => meet::worker_url(),
        'token' => aivirtualclassroom_guest_token($cm, $context, $aivirtualclassroom, $course, $guest),
        'tokenUrl' => (new moodle_url('/mod/aivirtualclassroom/guest.php', ['id' => $cm->id, 'k' => $key, 'refresh' => 1]))
            ->out(false),
        'videoPolicy' => $aivirtualclassroom->videopolicy,
        'myNotes' => '',
        'canSaveNotes' => false,
        'canQuiz' => false,
        'canAvatar' => false,
        'exportUrl' => null,
        'sesskey' => null,
        'guestUrl' => null,
        'title' => format_string($aivirtualclassroom->name, true, ['context' => $context]),
        'course' => '',
        'returnUrl' => $url->out(false),
        'breakoutsUrl' => null,
        'me' => ['uid' => $guest->id, 'name' => $guest->name, 'pic' => '', 'mod' => false, 'guest' => true],
        'maxVideo' => max(1, (int)(meet::config()->maxvideo ?? 12)),
        'studentScreenShare' => false,
        'simulcast' => true,
        'handGoal' => 0,
        'plan' => null,
    ];
    meet::output_room($config);
}

echo $OUTPUT->header();
echo $OUTPUT->heading(format_string($aivirtualclassroom->name));
if ($blocked === 'guestlinkearly') {
    echo $OUTPUT->notification(get_string(
        'guestlinkearly',
        'mod_aivirtualclassroom',
        userdate($aivirtualclassroom->timeopen - meet::EARLY_JOIN)
    ), 'info');
    echo $OUTPUT->footer();
    die;
}
if ($blocked !== null) {
    echo $OUTPUT->notification(get_string($blocked, 'mod_aivirtualclassroom'), 'warning');
    echo $OUTPUT->footer();
    die;
}
echo html_writer::start_tag('form', ['method' => 'get', 'action' => $url->out_omit_querystring(), 'class' => 'mt-3']);
echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'id', 'value' => $cm->id]);
echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => 'k', 'value' => $key]);
echo html_writer::label(
    get_string('yourname', 'mod_aivirtualclassroom'),
    'aivirtualclassroom-guestname',
    true,
    ['class' => 'form-label']
);
echo html_writer::empty_tag('input', ['type' => 'text', 'name' => 'name', 'id' => 'aivirtualclassroom-guestname',
    'required' => 'required',
    'maxlength' => 60, 'class' => 'form-control mb-3', 'autocomplete' => 'name']);
echo html_writer::empty_tag('input', ['type' => 'submit', 'value' => get_string('join', 'mod_aivirtualclassroom'),
    'class' => 'btn btn-primary']);
echo html_writer::end_tag('form');
echo $OUTPUT->footer();
