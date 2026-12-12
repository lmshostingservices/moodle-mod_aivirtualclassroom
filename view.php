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
 * Activity landing page: join button, schedule, recordings, links for teachers.
 *
 * @package    mod_aivirtualclassroom
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

use mod_aivirtualclassroom\local\meet;

require(__DIR__ . '/../../config.php');
require_once($CFG->libdir . '/completionlib.php');

$id = required_param('id', PARAM_INT);
$deleterec = optional_param('deleterec', 0, PARAM_INT);
$newguestlink = optional_param('newguestlink', 0, PARAM_BOOL);
$confirm = optional_param('confirm', 0, PARAM_BOOL);

[$course, $cm] = get_course_and_cm_from_cmid($id, 'aivirtualclassroom');
$aivirtualclassroom = $DB->get_record('aivirtualclassroom', ['id' => $cm->instance], '*', MUST_EXIST);
require_login($course, true, $cm);
$context = context_module::instance($cm->id);
require_capability('mod/aivirtualclassroom:view', $context);

$url = new moodle_url('/mod/aivirtualclassroom/view.php', ['id' => $cm->id]);
$PAGE->set_url($url);
$PAGE->set_title(format_string($aivirtualclassroom->name));
$PAGE->set_heading(format_string($course->fullname));

$canmoderate = has_capability('mod/aivirtualclassroom:moderate', $context);

// Replace the guest invite link (moderators): the old link stops working at once.
if ($newguestlink && $canmoderate && $aivirtualclassroom->guestaccess && confirm_sesskey()) {
    meet::rotate_guest_key($aivirtualclassroom->id);
    redirect($url, get_string('guestlinkrenewed', 'mod_aivirtualclassroom'), null, \core\output\notification::NOTIFY_SUCCESS);
}

// Delete a recording (moderators).
if ($deleterec && $canmoderate) {
    $rec = $DB->get_record('aivirtualclassroom_rec', ['id' => $deleterec,
        'aivirtualclassroomid' => $aivirtualclassroom->id], '*', MUST_EXIST);
    if ($confirm && confirm_sesskey()) {
        meet::delete_remote_many([$rec->storagekey]);
        $DB->delete_records('aivirtualclassroom_rec', ['id' => $rec->id]);
        redirect($url, get_string('recordingdeleted', 'mod_aivirtualclassroom'), null, \core\output\notification::NOTIFY_SUCCESS);
    }
    echo $OUTPUT->header();
    echo $OUTPUT->confirm(
        get_string('confirmdeleterecording', 'mod_aivirtualclassroom', userdate($rec->timecreated)),
        new moodle_url($url, ['deleterec' => $rec->id, 'confirm' => 1, 'sesskey' => sesskey()]),
        $url
    );
    echo $OUTPUT->footer();
    exit;
}

$event = \mod_aivirtualclassroom\event\course_module_viewed::create(['objectid' => $aivirtualclassroom->id, 'context' => $context]);
$event->add_record_snapshot('course', $course);
$event->add_record_snapshot('aivirtualclassroom', $aivirtualclassroom);
$event->trigger();
$completion = new completion_info($course);
$completion->set_module_viewed($cm);

$now = time();
$canjoin = has_capability('mod/aivirtualclassroom:join', $context);
$configured = meet::is_configured();
$data = [
    'notconfigured' => $configured ? '' : get_string(
        meet::has_credentials() ? 'waitingforlmslabs' : 'notconfigured',
        'mod_aivirtualclassroom'
    ),
];

// Schedule.
if ($aivirtualclassroom->timeopen) {
    $end = $aivirtualclassroom->timeopen + $aivirtualclassroom->duration * 60;
    $data['schedule'] = get_string('scheduledfor', 'mod_aivirtualclassroom', (object)[
        'start' => userdate($aivirtualclassroom->timeopen),
        'duration' => format_time($aivirtualclassroom->duration * 60),
    ]);
    $data['ended'] = $now > $end;
}

// Join button. Students can join from 15 minutes before the scheduled start; moderators any time.
$early = $aivirtualclassroom->timeopen && $now < $aivirtualclassroom->timeopen - 900;
if ($canjoin && $configured) {
    if ($early && !$canmoderate) {
        $data['notopenyet'] = get_string('notopenyet', 'mod_aivirtualclassroom', userdate($aivirtualclassroom->timeopen - 900));
    } else {
        $data['joinurl'] = (new moodle_url('/mod/aivirtualclassroom/room.php', ['id' => $cm->id]))->out(false);
    }
}

// Guest invite link for moderators.
if ($canmoderate && $aivirtualclassroom->guestaccess && $aivirtualclassroom->guestkey) {
    $guesturl = meet::guest_url($cm->id, $aivirtualclassroom->guestkey)->out(false);
    $renew = new single_button(
        new moodle_url($url, ['newguestlink' => 1]),
        get_string('guestlinknew', 'mod_aivirtualclassroom'),
        'post'
    );
    $renew->class = 'd-inline-block';
    $renew->add_action(new confirm_action(get_string('guestlinknew_confirm', 'mod_aivirtualclassroom')));
    $data['guest'] = [
        'url' => $guesturl,
        'invite' => meet::guest_invite($aivirtualclassroom, $course, $context, $guesturl),
        'validity' => $aivirtualclassroom->timeopen ? get_string('guestlinkvalidity', 'mod_aivirtualclassroom', (object)[
            'from' => userdate($aivirtualclassroom->timeopen - meet::EARLY_JOIN),
            'until' => userdate($aivirtualclassroom->timeopen + $aivirtualclassroom->duration * 60 + meet::GUEST_GRACE),
        ]) : get_string('guestlinkvalidity_open', 'mod_aivirtualclassroom'),
        'renewbutton' => $OUTPUT->render($renew),
    ];
    $PAGE->requires->js_call_amd('mod_aivirtualclassroom/guestlink', 'init');
}

// Personal progress against completion rules.
if (!$canmoderate && ($aivirtualclassroom->completionattendance || $aivirtualclassroom->completionhandraises)) {
    $data['progress'] = get_string('yourprogress', 'mod_aivirtualclassroom', (object)[
        'minutes' => floor(meet::seconds_attended($aivirtualclassroom->id, $USER->id) / 60),
        'hands' => meet::hand_raises($aivirtualclassroom->id, $USER->id),
    ]);
}

// AI class summaries (written at the end of each class from the captions).
$summaries = $DB->get_records_select(
    'aivirtualclassroom_snote',
    "aivirtualclassroomid = ? AND " . $DB->sql_like('roomkey', '?'),
    [$aivirtualclassroom->id, 'sum-%'],
    'session DESC, roomkey ASC',
    '*',
    0,
    3
);
$data['summaries'] = [];
foreach ($summaries as $s) {
    $data['summaries'][] = [
        'title' => $s->roomname . ' · ' . userdate(
            $s->session ?: $s->timemodified,
            get_string('strftimedatetimeshort', 'core_langconfig')
        ),
        'content' => $s->content,
    ];
}
$data['hassummaries'] = !empty($data['summaries']);

// Teacher tools.
$data['tools'] = [];
if (has_capability('mod/aivirtualclassroom:managebreakouts', $context)) {
    $data['tools'][] = [
        'url' => (new moodle_url('/mod/aivirtualclassroom/breakouts.php', ['id' => $cm->id]))->out(false),
        'label' => get_string('managebreakouts', 'mod_aivirtualclassroom'),
        'class' => 'btn-secondary',
    ];
}
$data['tools'][] = [
    'url' => (new moodle_url('/mod/aivirtualclassroom/export.php', ['id' => $cm->id, 'type' => 'mine']))->out(false),
    'label' => get_string('exportmynotes', 'mod_aivirtualclassroom'),
    'class' => 'btn-outline-secondary',
];
if ($DB->record_exists('aivirtualclassroom_snote', ['aivirtualclassroomid' => $aivirtualclassroom->id])) {
    $data['tools'][] = [
        'url' => (new moodle_url('/mod/aivirtualclassroom/export.php', ['id' => $cm->id, 'type' => 'shared']))->out(false),
        'label' => get_string('exportsharednotes', 'mod_aivirtualclassroom'),
        'class' => 'btn-outline-secondary',
    ];
}
if (has_capability('mod/aivirtualclassroom:viewreport', $context)) {
    $data['tools'][] = [
        'url' => (new moodle_url('/mod/aivirtualclassroom/report.php', ['id' => $cm->id]))->out(false),
        'label' => get_string('attendancereport', 'mod_aivirtualclassroom'),
        'class' => 'btn-secondary',
    ];
}

// Recordings.
$data['canrecordings'] = has_capability('mod/aivirtualclassroom:viewrecordings', $context);
$data['recordings'] = [];
if ($data['canrecordings']) {
    $recs = $DB->get_records('aivirtualclassroom_rec', ['aivirtualclassroomid' => $aivirtualclassroom->id], 'timecreated DESC');
    foreach ($recs as $rec) {
        $data['recordings'][] = [
            'date' => userdate($rec->timestarted ?: $rec->timecreated),
            'length' => format_time($rec->seconds),
            'size' => display_size($rec->bytes),
            'watchurl' => (new moodle_url('/mod/aivirtualclassroom/play.php', ['id' => $cm->id, 'r' => $rec->id]))->out(false),
            'deleteurl' => $canmoderate ? (new moodle_url($url, ['deleterec' => $rec->id]))->out(false) : '',
        ];
    }
}
$data['hasrecordings'] = !empty($data['recordings']);

echo $OUTPUT->header();
echo $OUTPUT->render_from_template('mod_aivirtualclassroom/view', $data);
echo $OUTPUT->footer();
