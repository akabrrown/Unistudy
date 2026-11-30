"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const lectureTitle_1 = require("./lectureTitle");
(0, node_test_1.default)('formatCourseCode inserts space between department and code', () => {
    strict_1.default.equal((0, lectureTitle_1.formatCourseCode)('BSIT303'), 'BSIT 303');
    strict_1.default.equal((0, lectureTitle_1.formatCourseCode)('bcpc207'), 'BCPC 207');
    strict_1.default.equal((0, lectureTitle_1.formatCourseCode)('BITM 309'), 'BITM 309');
    strict_1.default.equal((0, lectureTitle_1.formatCourseCode)(''), '');
    strict_1.default.equal((0, lectureTitle_1.formatCourseCode)(null), '');
});
(0, node_test_1.default)('cleanLectureTitle strips file extensions and raw noise', () => {
    strict_1.default.equal((0, lectureTitle_1.cleanLectureTitle)('06 Week 6 Lecture.pdf'), 'Week 6: Lecture');
    strict_1.default.equal((0, lectureTitle_1.cleanLectureTitle)('02 Week 3-4 Lecture.pdf'), 'Weeks 3 & 4: Lecture');
    strict_1.default.equal((0, lectureTitle_1.cleanLectureTitle)('RESEARCH METHODS WEEK 7.pptx'), 'Week 7: Research Methods');
    strict_1.default.equal((0, lectureTitle_1.cleanLectureTitle)('informationsystemssecurity-Introductionweek1.pptx'), 'Week 1: Info System Security');
    strict_1.default.equal((0, lectureTitle_1.cleanLectureTitle)('BSIT 303 DBMS II Week 5 Presentation.pptx'), 'Week 5: DBMS II');
    strict_1.default.equal((0, lectureTitle_1.cleanLectureTitle)('Week 5 Leadership_ Trust_ Power and Ethics (1).pdf'), 'Week 5: Leadership Trust Power and Ethics');
    strict_1.default.equal((0, lectureTitle_1.cleanLectureTitle)('BSIT315_L01_3-Tier_Applications.pdf'), 'Lecture 1: 3-Tier Applications');
    strict_1.default.equal((0, lectureTitle_1.cleanLectureTitle)('phpcheatsheet.pdf'), 'PHP Cheat Sheet');
    strict_1.default.equal((0, lectureTitle_1.cleanLectureTitle)(null), 'Untitled Lecture');
});
