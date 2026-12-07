/** Read the model-facing section, independent of section order or native compaction. */
export function plannerSection(text:string,marker:string,fallback:any={}):any{
  const value=text.split(marker+'\n')[1]?.split('\n')[0];
  return value?JSON.parse(value):fallback;
}
export function plannerFacts(text:string,overview:any):any[]{
  const catalogue=plannerSection(text,'完整事实目录：',undefined);
  return catalogue?.items?catalogue.items.filter((item:any)=>!item.inherited&&item.assessment_state==='active').sort((a:any,b:any)=>Number(b.id)-Number(a.id)):overview.recent_facts??[];
}
