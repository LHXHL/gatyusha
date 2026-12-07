import assert from 'node:assert/strict';
import {test} from 'node:test';
import {findingMarkdown,findingsMarkdown} from '../src/domains/findings/report.ts';

test('finding exports preserve historical text while declaring unverified report state',()=>{
 const f={id:'17',name:'Local fixture',vulnclass:'fixture',severity:'medium',status:'pending',
  created_at:'2026-12-06T00:00:00Z',report_status:'awaiting_verification',verification_status:'not_reviewed',
  evidence_version:1,report_evidence_version:1,report:'Historical report body is retained.'};
 for(const markdown of [findingMarkdown(f,new Date('2026-12-06')),findingsMarkdown([f],new Date('2026-12-06'))]){
  assert.match(markdown,/报告整理状态.*待独立验证/);
  assert.match(markdown,/独立复核状态.*未独立复核/);
  assert.match(markdown,/尚未通过独立验证/);
  assert.match(markdown,/Historical report body is retained/);
 }
 const verified=findingMarkdown({...f,report_status:'completed',verification_status:'verified'},new Date('2026-12-06'));
 assert.match(verified,/报告整理状态.*整理完成/);assert.match(verified,/独立复核状态.*已独立验证/);
 assert.doesNotMatch(verified,/尚未通过独立验证/);
});
