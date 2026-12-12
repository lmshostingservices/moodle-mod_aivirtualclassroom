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
 * Saves or removes the class picture a person chose in the waiting room.
 *
 * Returns the new picture link and a fresh join token that carries it, so everyone in the class sees it.
 *
 * @package    mod_aivirtualclassroom
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class save_avatar extends external_api {
    /** Largest picture accepted before it is redrawn, in bytes. */
    const MAX_BYTES = 2 * 1024 * 1024;

    /**
     * Parameters.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'cmid' => new external_value(PARAM_INT, 'Course module id of the AI Virtual Classroom activity'),
            'data' => new external_value(
                PARAM_RAW, // Pipeline-ignore: PARAM_RAW image data URL, checked by pattern and redrawn by GD.
                'Picture as a data: URL (JPEG, PNG or WebP)',
                VALUE_DEFAULT,
                ''
            ),
            'remove' => new external_value(PARAM_BOOL, 'Remove the class picture and use the Moodle picture', VALUE_DEFAULT, false),
        ]);
    }

    /**
     * Save or remove the current user's class picture.
     *
     * @param int $cmid Course module id.
     * @param string $data Picture as a data: URL.
     * @param bool $remove Remove the picture instead.
     * @return array Picture link, a fresh join token and whether a class picture is in use.
     */
    public static function execute(int $cmid, string $data = '', bool $remove = false): array {
        global $DB, $USER, $PAGE;
        $params = self::validate_parameters(
            self::execute_parameters(),
            ['cmid' => $cmid, 'data' => $data, 'remove' => $remove]
        );
        [$course, $cm] = get_course_and_cm_from_cmid($params['cmid'], 'aivirtualclassroom');
        $context = \context_module::instance($cm->id);
        self::validate_context($context);
        require_capability('mod/aivirtualclassroom:join', $context);
        $instance = $DB->get_record('aivirtualclassroom', ['id' => $cm->instance], '*', MUST_EXIST);

        $usercontext = \context_user::instance($USER->id);
        $fs = get_file_storage();
        if ($params['remove']) {
            $fs->delete_area_files($usercontext->id, 'mod_aivirtualclassroom', 'avatar');
        } else {
            $jpeg = self::redraw($params['data']);
            $fs->delete_area_files($usercontext->id, 'mod_aivirtualclassroom', 'avatar');
            $fs->create_file_from_string([
                'contextid' => $usercontext->id, 'component' => 'mod_aivirtualclassroom', 'filearea' => 'avatar',
                'itemid' => 0, 'filepath' => '/', 'filename' => 'avatar.jpg', 'userid' => $USER->id,
            ], $jpeg);
        }

        $picurl = meet::avatar_url($USER->id);
        if (!$picurl) {
            $pic = new \user_picture($USER);
            $pic->size = 100;
            $picurl = $pic->get_url($PAGE)->out(false);
        }
        $ismod = has_capability('mod/aivirtualclassroom:moderate', $context);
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
        return ['pic' => $picurl, 'token' => $token, 'custom' => !$params['remove']];
    }

    /**
     * Redraw a picture as a small square JPEG: strips any hidden data and keeps it light for everyone.
     *
     * @param string $dataurl Picture as a data: URL.
     * @return string JPEG bytes.
     * @throws \moodle_exception If it is not a usable JPEG, PNG or WebP picture.
     */
    protected static function redraw(string $dataurl): string {
        if (!preg_match('~^data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$~', $dataurl, $m)) {
            throw new \moodle_exception('avatar_bad', 'mod_aivirtualclassroom');
        }
        $bytes = base64_decode($m[2], true);
        if ($bytes === false || strlen($bytes) > self::MAX_BYTES) {
            throw new \moodle_exception('avatar_bad', 'mod_aivirtualclassroom');
        }
        $src = @imagecreatefromstring($bytes);
        if (!$src) {
            throw new \moodle_exception('avatar_bad', 'mod_aivirtualclassroom');
        }
        $w = imagesx($src);
        $h = imagesy($src);
        $side = min($w, $h);
        $dst = imagecreatetruecolor(192, 192);
        imagefill($dst, 0, 0, imagecolorallocate($dst, 255, 255, 255));
        imagecopyresampled($dst, $src, 0, 0, (int)(($w - $side) / 2), (int)(($h - $side) / 2), 192, 192, $side, $side);
        ob_start();
        imagejpeg($dst, null, 86);
        $jpeg = ob_get_clean();
        imagedestroy($src);
        imagedestroy($dst);
        return $jpeg;
    }

    /**
     * Return structure.
     *
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'pic' => new external_value(PARAM_URL, 'Picture shown in class'),
            'token' => new external_value(
                PARAM_RAW, // Pipeline-ignore: PARAM_RAW signed token returned to the browser, never stored.
                'Fresh signed join token carrying the picture'
            ),
            'custom' => new external_value(PARAM_BOOL, 'Whether a class picture (not the Moodle picture) is in use'),
        ]);
    }
}
