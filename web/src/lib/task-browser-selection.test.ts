import assert from 'node:assert/strict';
import {test} from 'node:test';
import {emptyBrowserSelection,parseBrowserSelection,reconcileBrowserSelection,selectBrowserTab} from './task-browser-selection';

const sessions=[{id:'a',tabs:[{id:'a1'},{id:'a2'},{id:'a3'}]},{id:'b',tabs:[{id:'b1'},{id:'b2'}]}];
test('user selection is remembered independently for each environment and survives background tab creation',()=>{
  let selection=reconcileBrowserSelection(emptyBrowserSelection(),sessions);
  selection=selectBrowserTab(selection,'a','a2');selection=selectBrowserTab(selection,'b','b2');
  selection=reconcileBrowserSelection(selectBrowserTab(selection,'a'),[{...sessions[0]!,tabs:[...sessions[0]!.tabs,{id:'agent-background'}]},sessions[1]!],sessions);
  assert.equal(selection.environment,'a');assert.equal(selection.tabs.a,'a2');assert.equal(selection.tabs.b,'b2');
});
test('removing the selected tab picks its next or previous neighbour, and removes stale environment identifiers',()=>{
  const selection={environment:'a',tabs:{a:'a2',b:'b2',removed:'old'}};
  assert.deepEqual(reconcileBrowserSelection(selection,[{id:'a',tabs:[{id:'a1'},{id:'a3'}]}],sessions),{environment:'a',tabs:{a:'a3'}});
  assert.equal(reconcileBrowserSelection({...selection,tabs:{a:'a3'}},[{id:'a',tabs:[{id:'a1'},{id:'a2'}]}],sessions).tabs.a,'a2');
});
test('only valid non-secret identifiers are restored; stale state cannot select a missing live page',()=>{
  assert.deepEqual(parseBrowserSelection('{"environment":"a","tabs":{"a":"a2","secret":"https://private.invalid/token"}}'),{environment:'a',tabs:{a:'a2'}});
  assert.deepEqual(parseBrowserSelection('not-json'),emptyBrowserSelection());
  assert.deepEqual(reconcileBrowserSelection({environment:'missing',tabs:{a:'closed'}},sessions),{environment:'a',tabs:{a:'a1',b:'b1'}});
});
