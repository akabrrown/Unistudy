"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const chatTitle_1 = require("./chatTitle");
(0, node_test_1.default)('cleanChatTitle handles null, undefined, or empty inputs', () => {
    strict_1.default.equal((0, chatTitle_1.cleanChatTitle)(null), 'New Study Session');
    strict_1.default.equal((0, chatTitle_1.cleanChatTitle)(undefined), 'New Study Session');
    strict_1.default.equal((0, chatTitle_1.cleanChatTitle)(''), 'New Study Session');
    strict_1.default.equal((0, chatTitle_1.cleanChatTitle)('    '), 'New Study Session');
});
(0, node_test_1.default)('cleanChatTitle purges raw HTML and DOCTYPE fragments', () => {
    const raw1 = '<! DOCTYPE html> <html> <hend> <title>Student Registration System</title> <body>...';
    strict_1.default.equal((0, chatTitle_1.cleanChatTitle)(raw1), 'Student Registration System');
    const raw2 = '<! DOCTYPE html> <html> <hend> <title>Student Re';
    strict_1.default.equal((0, chatTitle_1.cleanChatTitle)(raw2), 'Student Re');
    const raw3 = '<div><h1>Separation of Powers in Ghana</h1><p>Explain the three arms...</p></div>';
    strict_1.default.equal((0, chatTitle_1.cleanChatTitle)(raw3, 50), 'Separation of Powers in Ghana');
});
(0, node_test_1.default)('cleanChatTitle strips markdown and slash commands', () => {
    strict_1.default.equal((0, chatTitle_1.cleanChatTitle)('/test BCPC 208 Contracts Law'), 'BCPC 208 Contracts Law');
    strict_1.default.equal((0, chatTitle_1.cleanChatTitle)('/plan Week 5 Macroeconomics Revision'), 'Week 5 Macroeconomics Revision');
    strict_1.default.equal((0, chatTitle_1.cleanChatTitle)('### Summary of Chapter 2: Tort Liability'), 'Summary of Chapter 2: Tort Liability');
    strict_1.default.equal((0, chatTitle_1.cleanChatTitle)('**Crucial Question:** What is Consideration?'), 'Crucial Question: What is Consideration?');
});
(0, node_test_1.default)('cleanChatTitle handles code blocks gracefully', () => {
    const code = '```python\ndef calculate_gpa(courses):\n    return sum(courses)/len(courses)\n```';
    strict_1.default.equal((0, chatTitle_1.cleanChatTitle)(code), 'Code & Implementation Discussion');
});
(0, node_test_1.default)('cleanChatTitle truncates cleanly at word boundaries', () => {
    const longPrompt = 'Can you thoroughly explain the principle of judicial review established in Marbury v Madison and how it applies to constitutional law in Ghana?';
    const cleaned = (0, chatTitle_1.cleanChatTitle)(longPrompt, 45);
    strict_1.default.ok(cleaned.length <= 48);
    strict_1.default.ok(cleaned.endsWith('...'));
    // Ensure it didn't cut words awkwardly
    strict_1.default.ok(!cleaned.includes(' judic...'));
});
