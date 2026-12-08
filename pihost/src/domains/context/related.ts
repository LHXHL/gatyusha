/** Local distributional search. A second pass through shared terms finds
 * related documents even when only a bridge document contains the query.
 * Scores rank navigation hints only. Exact lookup remains independent. */
function terms(text:string){
  const words=text.toLowerCase().match(/[\p{Script=Han}]+|[\p{L}\p{N}_-]{2,}/gu)??[];
  const counts=new Map<string,number>();
  const add=(word:string)=>counts.set(word,(counts.get(word)??0)+1);
  for(const word of words){
    if(/^\p{Script=Han}/u.test(word)){
      for(let i=1;i<word.length;i++)add(word.slice(i-1,i+1));
    }else if(word.length<=80)add(word);
  }
  return counts;
}

export function relatedDocuments<T extends {ref:string;sample:string}>(rows:T[],query:string){
  const vectors=rows.map(row=>terms(row.sample)),frequency=new Map<string,number>();
  for(const vector of vectors)for(const word of vector.keys())frequency.set(word,(frequency.get(word)??0)+1);
  function normalize(vector:Map<string,number>){
    let norm=0;
    for(const [word,count] of vector){
      const weight=(1+Math.log(count))*Math.log((rows.length+1)/(frequency.get(word)??1));
      vector.set(word,weight);norm+=weight*weight;
    }
    for(const [word,value] of vector)vector.set(word,value/(Math.sqrt(norm)||1));
    return vector;
  }
  const seed=normalize(terms(query)),expanded=new Map<string,number>();
  const dot=(a:Map<string,number>,b:Map<string,number>)=>{
    let score=0;
    for(const [word,value] of a)score+=value*(b.get(word)??0);
    return score;
  };
  const direct=vectors.map(v=>dot(seed,normalize(v)));
  const total=direct.reduce((a,b)=>a+b,0)||1;
  vectors.forEach((v,i)=>{
    if(!direct[i])return;
    for(const [word,value] of v)expanded.set(word,(expanded.get(word)??0)+value*direct[i]!/total);
  });
  return rows.map(({sample,...item},i)=>({...item,preview:sample.slice(0,240),
    score:direct[i]!+0.4*dot(vectors[i]!,expanded),direct_term_match:direct[i]!>0}))
    .filter(row=>row.score>0).sort((a,b)=>b.score-a.score||a.ref.localeCompare(b.ref));
}
