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
use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;
use mod_aivirtualclassroom\local\meet;

/**
 * Makes an AI quiz from the class slides (teachers only).
 *
 * The browser sends the slide text; this server asks LMS Labs to write the questions with the site's credentials,
 * so the API key never reaches the browser. Each quiz uses the site's LMS Labs credits.
 *
 * @package    mod_aivirtualclassroom
 * @copyright  2026 LMS Hosting Services
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class make_quiz extends external_api {
    /** Question types the class quiz can play. */
    const TYPES = ['mcq', 'truefalse', 'matching', 'categorysort', 'ordering', 'tapcard'];

    /**
     * Parameters.
     *
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'cmid' => new external_value(PARAM_INT, 'Course module id of the AI Virtual Classroom activity'),
            'title' => new external_value(
                PARAM_RAW, // Pipeline-ignore: PARAM_RAW cleaned to PARAM_TEXT in execute().
                'Quiz title',
                VALUE_DEFAULT,
                ''
            ),
            'text' => new external_value(
                PARAM_RAW, // Pipeline-ignore: PARAM_RAW slide text, trimmed in execute(), only sent to the AI, never shown.
                'Slide text the questions are written from'
            ),
            'count' => new external_value(PARAM_INT, 'Number of questions (1 to 20)', VALUE_DEFAULT, 5),
            'types' => new external_multiple_structure(
                new external_value(PARAM_ALPHA, 'Question type'),
                'Question types',
                VALUE_DEFAULT,
                []
            ),
            'voice' => new external_value(PARAM_BOOL, 'Read the questions aloud', VALUE_DEFAULT, false),
        ]);
    }

    /**
     * Ask LMS Labs to write the quiz.
     *
     * @param int $cmid Course module id.
     * @param string $title Quiz title.
     * @param string $text Slide text.
     * @param int $count Number of questions.
     * @param array $types Question types.
     * @param bool $voice Read the questions aloud.
     * @return array The questions (JSON), credits charged and the balance left.
     */
    public static function execute(
        int $cmid,
        string $title,
        string $text,
        int $count = 5,
        array $types = [],
        bool $voice = false
    ): array {
        global $CFG, $USER;
        require_once($CFG->libdir . '/filelib.php');
        $params = self::validate_parameters(self::execute_parameters(), [
            'cmid' => $cmid, 'title' => $title, 'text' => $text, 'count' => $count, 'types' => $types, 'voice' => $voice,
        ]);
        [, $cm] = get_course_and_cm_from_cmid($params['cmid'], 'aivirtualclassroom');
        $context = \context_module::instance($cm->id);
        self::validate_context($context);
        require_capability('mod/aivirtualclassroom:moderate', $context);
        \core\session\manager::write_close();

        $types = array_values(array_intersect($params['types'], self::TYPES));
        $title = trim(clean_param($params['title'], PARAM_TEXT));
        $title = $title !== '' ? $title : get_string('quiz', 'mod_aivirtualclassroom');
        $body = [
            'title' => \core_text::substr($title, 0, 200),
            'text' => \core_text::substr(trim($params['text']), 0, 60000),
            'count' => max(1, min(20, $params['count'])),
            'types' => $types ?: ['mcq'],
            'voice' => $params['voice'],
            'language' => current_language(),
        ];
        if (\core_text::strlen($body['text']) < 80) {
            throw new \moodle_exception('quiz_notext', 'mod_aivirtualclassroom');
        }
        [$siteid, $apikey, $server] = meet::credentials();
        if ($siteid === '' || $apikey === '') {
            throw new \moodle_exception('notconfigured', 'mod_aivirtualclassroom');
        }
        $body['siteId'] = $siteid;
        $body['apiKey'] = $apikey;

        $curl = new \curl();
        $res = $curl->post($server . '/api/lmslivelab/quiz', json_encode($body), [
            'CURLOPT_HTTPHEADER' => ['Content-Type: application/json'],
            'CURLOPT_TIMEOUT' => 240,
            'CURLOPT_CONNECTTIMEOUT' => 10,
        ]);
        $code = (int)($curl->get_info()['http_code'] ?? 0);
        $j = json_decode((string)$res, true);
        if ($code === 402) {
            throw new \moodle_exception('quiz_credits', 'mod_aivirtualclassroom', '', (object)[
                'needed' => (int)($j['needed'] ?? 0), 'balance' => (int)($j['balance'] ?? 0)]);
        }
        if ($code !== 200 || !is_array($j) || empty($j['questions']) || !is_array($j['questions'])) {
            throw new \moodle_exception('quiz_failed', 'mod_aivirtualclassroom');
        }
        if (method_exists('\\local_clientportal\\api', 'record_lmslabs_call')) {
            \local_clientportal\api::record_lmslabs_call(
                (int)$USER->id,
                (int)$context->id,
                'mod_aivirtualclassroom',
                ['charged' => (int)($j['charged'] ?? 0)],
                0,
                get_string('clientportal_quiz', 'mod_aivirtualclassroom')
            );
        }
        $result = ['questions' => json_encode($j['questions']), 'charged' => (int)($j['charged'] ?? 0)];
        if (isset($j['balance']) && is_numeric($j['balance'])) {
            $result['balance'] = (int)$j['balance'];
        }
        return $result;
    }

    /**
     * Return structure.
     *
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'questions' => new external_value(
                PARAM_RAW, // Pipeline-ignore: PARAM_RAW JSON returned to the browser, which checks every question.
                'Questions as JSON, checked again by the class quiz player'
            ),
            'charged' => new external_value(PARAM_INT, 'LMS Labs credits used'),
            'balance' => new external_value(PARAM_INT, 'LMS Labs credits left', VALUE_OPTIONAL),
        ]);
    }
}
