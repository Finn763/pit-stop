import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyIntent } from '../engine/map-intent.mjs'

test('pending approval, sign-off and confirmation requests stay read-only', () => {
  for (const request of [
    'Audit and fix only after my explicit approval',
    'Fix it only when I confirm',
    'Improve this project once you have my final approval',
    'Please refactor the parser. You need my permission to write.',
    'Fix this but ask for consent before saving',
    '请修复，但要等我最终确认',
    '请修复，但必须征得我的书面同意才可以修改',
    '修复问题，写入前要先问过我',
    'Please fix the problem, but ask before editing',
    'Fix after sign-off',
    'Fix it, but get my approval first',
    'Fix bugs, but wait for me to approve',
    'Audit and repair only if I explicitly confirm',
    'Repair, ask me before making changes',
    'Fix the broken build after receiving my consent',
    'Please fix it once I give the go-ahead',
    'Repair the repository pending my review',
    'Fix this, subject to approval',
    'Fix it after I approve the plan',
    '请检查并修复，但先等我确认',
    '请修复，但动手前要我确认',
    '请修复，写回前先问我',
    '等我批准才进行修改并修复',
    '修复需要我确认后进行',
    '先审计并修复，动手前须经我同意',
    '修复前先询问我',
    '检查并修复，等批准',
    '请先给方案，再决定是否修复',
  ]) assert.equal(classifyIntent(request),'audit',request)
})

test('already-authorized ordinary commands remain usable', () => {
  for (const request of ['fix the approval dialog','repair the confirmation page','请修复确认按钮','audit and fix issues',
    'Fix the Pending Approval checkbox','Fix the Pending Approval button','请修复等待确认按钮','fix the sign-off dialog','请修复等待确认页面']) {
    assert.equal(classifyIntent(request),'repair',request)
  }
})
