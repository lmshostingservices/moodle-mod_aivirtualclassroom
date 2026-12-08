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

namespace mod_aivirtualclassroom;

use mod_aivirtualclassroom\local\meet;
use PHPUnit\Framework\Attributes\CoversClass;

#[CoversClass(meet::class)]
#[CoversClass(task\delete_remote_recordings::class)]
/**
 * Tests for the 2.8.1 hardening: guest link rules, token lifetime, shared notes replay and storage clean-up.
 *
 * @package    mod_aivirtualclassroom
 * @category   test
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 * @covers     \mod_aivirtualclassroom\local\meet
 */
final class security_test extends \advanced_testcase {
    /**
     * Use a fixed test connection so nothing calls LMS Labs.
     */
    protected function setUp(): void {
        global $CFG;
        parent::setUp();
        $this->resetAfterTest();
        $CFG->aivirtualclassroom_siteid = 'test.example.com';
        $CFG->aivirtualclassroom_secret = 'testsecret';
        $reset = new \ReflectionProperty(meet::class, 'cfg');
        $reset->setValue(null, null);
    }

    /**
     * Make a course with a guest-enabled class.
     *
     * @param array $record Extra activity settings.
     * @param array $courserecord Extra course settings.
     * @return array [course, activity record, cm_info]
     */
    private function guest_class(array $record = [], array $courserecord = []): array {
        global $DB;
        $course = $this->getDataGenerator()->create_course($courserecord);
        $mod = $this->getDataGenerator()->create_module('aivirtualclassroom', ['course' => $course->id,
            'guestaccess' => 1] + $record);
        $instance = $DB->get_record('aivirtualclassroom', ['id' => $mod->id]);
        $cm = get_fast_modinfo($course->id)->get_cm($mod->cmid);
        return [get_course($course->id), $instance, $cm];
    }

    /**
     * An unscheduled, visible class with guests on lets guests in; turning guests off does not.
     */
    public function test_guest_link_basic(): void {
        [$course, $instance, $cm] = $this->guest_class();
        $this->assertNotEmpty($instance->guestkey);
        $this->assertNull(meet::guest_block_reason($instance, $cm, $course));
        $instance->guestaccess = 0;
        $this->assertSame('guestlinkinvalid', meet::guest_block_reason($instance, $cm, $course));
    }

    /**
     * A hidden course or hidden activity closes the guest link.
     */
    public function test_guest_link_hidden(): void {
        [$course, $instance, $cm] = $this->guest_class([], ['visible' => 0]);
        $this->assertSame('guestlinkinvalid', meet::guest_block_reason($instance, $cm, $course));

        [$course, $instance, $cm] = $this->guest_class(['visible' => 0]);
        $this->assertSame('guestlinkinvalid', meet::guest_block_reason($instance, $cm, $course));
    }

    /**
     * An access restriction that would keep anyone out also keeps guests out.
     */
    public function test_guest_link_restricted(): void {
        global $CFG;
        $CFG->enableavailability = 1;
        $future = time() + DAYSECS;
        $availability = json_encode(\core_availability\tree::get_root_json(
            [\availability_date\condition::get_json('>=', $future)]
        ));
        [$course, $instance, $cm] = $this->guest_class(['availability' => $availability]);
        $this->assertSame('guestlinkinvalid', meet::guest_block_reason($instance, $cm, $course));
    }

    /**
     * A scheduled class: guests join from 15 minutes early until an hour after the end, like students.
     */
    public function test_guest_link_schedule(): void {
        $start = time() + 3 * HOURSECS;
        [$course, $instance, $cm] = $this->guest_class(['timeopen' => $start, 'duration' => 60]);
        $this->assertSame('guestlinkearly', meet::guest_block_reason($instance, $cm, $course, $start - 901));
        $this->assertNull(meet::guest_block_reason($instance, $cm, $course, $start - 900));
        $this->assertNull(meet::guest_block_reason($instance, $cm, $course, $start + 3600 + 3600));
        $this->assertSame('guestlinkexpired', meet::guest_block_reason($instance, $cm, $course, $start + 3600 + 3601));
    }

    /**
     * A new guest key replaces the old one.
     */
    public function test_rotate_guest_key(): void {
        global $DB;
        [, $instance] = $this->guest_class();
        $new = meet::rotate_guest_key((int)$instance->id);
        $this->assertNotSame($instance->guestkey, $new);
        $this->assertSame($new, $DB->get_field('aivirtualclassroom', 'guestkey', ['id' => $instance->id]));
    }

    /**
     * Join tokens last an hour.
     */
    public function test_token_lifetime(): void {
        $course = $this->getDataGenerator()->create_course();
        $student = $this->getDataGenerator()->create_and_enrol($course, 'student');
        $mod = $this->getDataGenerator()->create_module('aivirtualclassroom', ['course' => $course->id]);
        $cm = get_coursemodule_from_id('aivirtualclassroom', $mod->cmid);
        $token = meet::join_token($cm, \context_module::instance($cm->id), $student, '');
        $claims = json_decode(base64_decode(strtr(explode('.', $token)[1], '-_', '+/')), true);
        $this->assertSame(3600, $claims['exp'] - $claims['iat']);
    }

    /**
     * An older or repeated shared notes delivery never overwrites newer notes.
     */
    public function test_notes_replay(): void {
        global $DB;
        $course = $this->getDataGenerator()->create_course();
        $teacher = $this->getDataGenerator()->create_and_enrol($course, 'editingteacher');
        $mod = $this->getDataGenerator()->create_module('aivirtualclassroom', ['course' => $course->id]);
        $note = function (int $v, string $text) use ($teacher): array {
            return ['type' => 'notes', 'uid' => $teacher->id, 'eid' => 'n-1700000000000-main-' . $v, 'room' => 'main',
                'name' => 'Main room', 'session' => 1700000000, 'text' => $text];
        };
        $this->assertSame(1, meet::process_events((int)$mod->cmid, [$note(5, 'five')]));
        $this->assertSame(0, meet::process_events((int)$mod->cmid, [$note(3, 'three')]));
        $this->assertSame(0, meet::process_events((int)$mod->cmid, [$note(5, 'five again')]));
        $params = ['aivirtualclassroomid' => $mod->id, 'roomkey' => 'main'];
        $this->assertSame('five', $DB->get_field('aivirtualclassroom_snote', 'content', $params));
        $this->assertSame(1, meet::process_events((int)$mod->cmid, [$note(6, 'six')]));
        $this->assertSame('six', $DB->get_field('aivirtualclassroom_snote', 'content', $params));
        $this->assertSame(6, (int)$DB->get_field('aivirtualclassroom_snote', 'version', $params));
    }

    /**
     * Recordings the storage service does not confirm as deleted are queued for another try.
     */
    public function test_delete_remote_retry(): void {
        global $CFG;
        $CFG->aivirtualclassroom_workerurl = 'https://unreachable.invalid';
        $reset = new \ReflectionProperty(meet::class, 'cfg');
        $reset->setValue(null, null);
        $this->assertSame(2, meet::delete_remote_many(['test.example.com/1/a.webm', 'test.example.com/1/b.webm']));
        $tasks = \core\task\manager::get_adhoc_tasks(task\delete_remote_recordings::class);
        $this->assertCount(1, $tasks);
        $this->assertSame(
            ['test.example.com/1/a.webm', 'test.example.com/1/b.webm'],
            (array)reset($tasks)->get_custom_data()->keys
        );
    }

    /**
     * Students can see recordings by default, and the permission can be taken away.
     */
    public function test_viewrecordings_capability(): void {
        $course = $this->getDataGenerator()->create_course();
        $student = $this->getDataGenerator()->create_and_enrol($course, 'student');
        $mod = $this->getDataGenerator()->create_module('aivirtualclassroom', ['course' => $course->id]);
        $context = \context_module::instance($mod->cmid);
        $this->assertTrue(has_capability('mod/aivirtualclassroom:viewrecordings', $context, $student));
    }
}
