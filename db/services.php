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
 * External services used by the AI Virtual Classroom class room.
 *
 * @package    mod_aivirtualclassroom
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

defined('MOODLE_INTERNAL') || die();

$functions = [
    'mod_aivirtualclassroom_renew_token' => [
        'classname' => \mod_aivirtualclassroom\external\renew_token::class,
        'description' => 'Renew the class join token, checking access again.',
        'type' => 'read',
        'ajax' => true,
        'capabilities' => 'mod/aivirtualclassroom:join',
    ],
    'mod_aivirtualclassroom_save_notes' => [
        'classname' => \mod_aivirtualclassroom\external\save_notes::class,
        'description' => 'Autosave the current user\'s private class notes.',
        'type' => 'write',
        'ajax' => true,
        'capabilities' => 'mod/aivirtualclassroom:join',
    ],
    'mod_aivirtualclassroom_save_avatar' => [
        'classname' => \mod_aivirtualclassroom\external\save_avatar::class,
        'description' => 'Save or remove the current user\'s class picture.',
        'type' => 'write',
        'ajax' => true,
        'capabilities' => 'mod/aivirtualclassroom:join',
    ],
    'mod_aivirtualclassroom_make_quiz' => [
        'classname' => \mod_aivirtualclassroom\external\make_quiz::class,
        'description' => 'Make an AI quiz from the class slides (teachers).',
        'type' => 'write',
        'ajax' => true,
        'capabilities' => 'mod/aivirtualclassroom:moderate',
    ],
];
