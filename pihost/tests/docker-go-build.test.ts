import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {request} from 'node:http';
import {copyFile,mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const exec=promisify(execFile),root=fileURLToPath(new URL('../../',import.meta.url));
const dockerfile=await readFile(path.join(root,'Dockerfile'),'utf8');
const installer=await readFile(path.join(root,'pihost/scripts/install-network-runtime.sh'),'utf8');
const helper=await readFile(path.join(root,'pihost/scripts/go-build-env.sh'),'utf8');
const stage=(name:string)=>dockerfile.split(new RegExp('^FROM .+ AS '+name+'\\r?$','m'))[1]?.split(/^FROM /m)[0]??'';

test('Go Docker stages retain legacy syntax and isolate dependency layers from source changes',()=>{
 assert.doesNotMatch(dockerfile,/^RUN\s+--mount\b/m,'the installed Python updater uses Engine /build, without BuildKit opt-in');
 const networkDeps=stage('network-deps'),networkBuild=stage('network-build'),fingerprintDeps=stage('fingerprint-deps'),fingerprintBuild=stage('fingerprint-build');
 assert.ok(networkDeps&&networkBuild&&fingerprintDeps&&fingerprintBuild);
 assert.match(networkDeps,/GATYUSHA_NETWORK_COMPONENTS=frp\s+sh scripts\/install-network-runtime\.sh/);
 assert.match(networkDeps,/COPY pihost\/network-runtime\/go\.mod pihost\/network-runtime\/go\.sum/);
 assert.match(networkDeps,/go_download_retry go mod download/);
 assert.doesNotMatch(networkDeps,/COPY pihost\/network-runtime\/\s/,'FRP and module layers must not depend on connector source');
 assert.match(networkBuild,/COPY pihost\/network-runtime\/\s/);assert.match(networkBuild,/GATYUSHA_NETWORK_COMPONENTS=connector/);
 assert.match(fingerprintDeps,/COPY pihost\/fingerprint-engine\/go\.mod pihost\/fingerprint-engine\/go\.sum/);
 assert.match(fingerprintDeps,/go_download_retry go mod download/);
 assert.doesNotMatch(fingerprintDeps,/COPY pihost\/fingerprint-engine\/\s/);
 assert.match(fingerprintBuild,/COPY pihost\/fingerprint-engine\/\s/);assert.match(fingerprintBuild,/go build -trimpath/);
 for(const body of [networkDeps,fingerprintDeps]){
  assert.match(body,/ARG GOPROXY=/);assert.match(body,/ARG GOSUMDB=/);
  assert.match(body,/GOMODCACHE=\/go\/pkg\/mod GOCACHE=\/root\/\.cache\/go-build/);
 }
});

test('network installer keeps standalone all-components behavior and checked, bounded dependency retries',()=>{
 assert.match(installer,/COMPONENTS="\$\{GATYUSHA_NETWORK_COMPONENTS:-all\}"/);
 assert.match(installer,/all\|frp\|connector/);
 assert.match(installer,/go_download_retry env CGO_ENABLED=0/);assert.match(installer,/go_download_retry go mod download/);
 assert.match(installer,/sha256sum -c -/,'the pinned Wintun asset checksum is retained');
 assert.match(installer,/go-build-env\.sh/);assert.match(helper,/GOSUMDB="\$\{GOSUMDB:-sum\.golang\.org\}"/);
 assert.match(helper,/\[ "\$GOSUMDB" = off \]/);assert.match(helper,/go_download_attempt" -ge 3/);
 assert.doesNotMatch(helper,/\beval\b(?=\s+"?\$)|go env -w|GOSUMDB=off|GOINSECURE=/);
});

async function socketPath(){
 const {stdout}=await exec('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}']);
 const endpoint=stdout.trim();
 if(endpoint.startsWith('unix://'))return decodeURIComponent(endpoint.slice('unix://'.length));
 if(endpoint.startsWith('npipe:'))return '\\\\.\\pipe\\'+endpoint.split('/').filter(Boolean).at(-1)!;
 throw new Error('Offline fixture requires a local Unix socket or named-pipe Docker context');
}
async function legacyBuild(socket:string,archive:string,image:string):Promise<string>{
 const body=await readFile(archive),query=new URLSearchParams({version:'1',t:image,target:'fixture-build',dockerfile:'Dockerfile',rm:'1',forcerm:'1',pull:'0',networkmode:'none'});
 return new Promise((resolve,reject)=>{
  const req=request({socketPath:socket,path:'/build?'+query,method:'POST',headers:{'content-type':'application/x-tar','content-length':body.length}},res=>{
   const chunks:Buffer[]=[];res.on('data',chunk=>chunks.push(Buffer.from(chunk)));res.on('error',reject);res.on('end',()=>{
    const response=Buffer.concat(chunks).toString('utf8');
    if(!res.statusCode||res.statusCode>=400){reject(new Error('Local legacy Docker fixture failed: '+res.statusCode+' '+response.slice(-1500)));return;}
    let stream='';
    try{for(const line of response.split('\n').filter(line=>line.trim())){const event=JSON.parse(line);if(event.error)throw new Error(event.error);stream+=event.stream??'';}resolve(stream);}catch(error){reject(error);}
   });
  });
  req.on('error',reject);req.setTimeout(180000,()=>req.destroy(new Error('Local legacy Docker fixture timed out')));req.end(body);
 });
}

test('offline Engine legacy build and real Go compiler reuse their existing caches',{skip:process.env.GATYUSHA_DOCKER_GO_CACHE_TEST!=='1',timeout:180000},async()=>{
 const base=process.env.GATYUSHA_GO_TEST_IMAGE??'golang:1.26-bookworm';
 await exec('docker',['image','inspect',base]).catch(()=>{throw new Error('Offline Go fixture requires the Go image already present locally; no image will be pulled');});
 const directory=await mkdtemp(path.join(tmpdir(),'gatyusha-go-cache-')),context=path.join(directory,'context'),archive=path.join(directory,'context.tar');
 const prefix='gatyusha-go-cache-fixture-'+process.pid+'-'+Date.now(),first=prefix+':first',changed=prefix+':changed';
 const inspect=async(image:string)=>JSON.parse((await exec('docker',['image','inspect',image,'--format','{{json .}}'])).stdout);
 const run=async(image:string)=>String((await exec('docker',['run','--rm','--pull=never','--network=none',image])).stdout).trim();
 let transcript='';
 try{
  await mkdir(context);await copyFile(path.join(root,'pihost/scripts/go-build-env.sh'),path.join(context,'go-build-env.sh'));
  const cacheEnv=dockerfile.match(/^ENV GOPROXY=.*GOMODCACHE=\/go\/pkg\/mod GOCACHE=\/root\/\.cache\/go-build\r?$/m)![0].trim();
  await writeFile(path.join(context,'Dockerfile'),[
   'FROM '+base+' AS fixture-deps','WORKDIR /fixture','ARG GOPROXY','ARG GOSUMDB',cacheEnv,
   'COPY go-build-env.sh ./','COPY go.mod go.sum ./',
   'RUN . ./go-build-env.sh && go_download_retry go mod download && printf dependency-layer > /dependency-layer',
   'FROM fixture-deps AS fixture-build','COPY main.go ./','RUN CGO_ENABLED=0 go build -trimpath -o /fixture-result .','ENTRYPOINT ["/fixture-result"]','',
  ].join('\n'));
  await writeFile(path.join(context,'go.mod'),'module gatyusha/offline-cache-fixture\n\ngo 1.26.0\n');await writeFile(path.join(context,'go.sum'),'');
  const source=(version:string)=>'package main\nimport "fmt"\nfunc main(){fmt.Println("'+version+'")}\n';
  await writeFile(path.join(context,'main.go'),source('fixture-v1'));
  const socket=await socketPath(),pack=()=>exec('tar',['-cf',archive,'-C',context,'.']);
  await pack();transcript+=await legacyBuild(socket,archive,first);const cold=await inspect(first);assert.equal(await run(first),'fixture-v1');
  const warmLog=await legacyBuild(socket,archive,first);transcript+=warmLog;const warm=await inspect(first);
  assert.equal(warm.Id,cold.Id,'an unchanged context reuses the exact local legacy-build image');assert.match(warmLog,/Using cache/);
  await writeFile(path.join(context,'main.go'),source('fixture-v2'));await pack();
  const changedLog=await legacyBuild(socket,archive,changed);transcript+=changedLog;const next=await inspect(changed);
  assert.equal(await run(changed),'fixture-v2');assert.notEqual(next.Id,cold.Id);
  assert.deepEqual(next.RootFS.Layers.slice(0,-2),cold.RootFS.Layers.slice(0,-2),'module/helper dependency layers survive a source-only change');assert.match(changedLog,/Using cache/);
  const script=[
   'set -eu','export GOCACHE=/tmp/isolated-go-cache','go build -x -trimpath -o /tmp/fixture-result . 2>/tmp/cold-trace',
   'go build -x -trimpath -o /tmp/fixture-result . 2>/tmp/warm-trace',
   'grep -q "/compile " /tmp/cold-trace','if grep -Eq "/(compile|link) " /tmp/warm-trace; then cat /tmp/warm-trace; exit 91; fi',
   'test "$(/tmp/fixture-result)" = fixture-v2',
   '. ./go-build-env.sh','sleep(){ :; }','attempts=0','retry_fixture(){ attempts=$((attempts+1)); test "$attempts" -ge 3; }',
   'go_download_retry retry_fixture','test "$attempts" = 3','attempts=0','always_fail(){ attempts=$((attempts+1)); return 7; }',
   'if go_download_retry always_fail; then exit 92; else test "$?" = 7; fi','test "$attempts" = 3','printf "GO_CACHE_AND_RETRY_VERIFIED\\n"',
  ].join('\n');
  const hot=await exec('docker',['run','--rm','--pull=never','--network=none','--entrypoint','sh',changed,'-ceu',script],{maxBuffer:1024*1024,timeout:120000});assert.match(hot.stdout,/GO_CACHE_AND_RETRY_VERIFIED/);
  await assert.rejects(exec('docker',['run','--rm','--pull=never','--network=none','-e','GOSUMDB=off','--entrypoint','sh',changed,'-ceu','. ./go-build-env.sh; exit 0']),error=>Number((error as {code:unknown}).code)===2);
  console.log('DOCKER_GO_CACHE_RECEIPT',JSON.stringify({builder_api:'1',network:'none',external_modules:0,identical_image_reused:true,source_change_reuses_dependency_layers:true,compiler_second_pass_reused:true,bounded_retry_attempts:3,checksum_off_rejected:true}));
 }catch(error){console.error('OFFLINE_GO_CACHE_FAILURE',transcript.slice(-4000));throw error;}
 finally{
  assert.ok(first.startsWith(prefix+':')&&changed.startsWith(prefix+':'));await exec('docker',['image','rm','-f',first,changed]).catch(()=>{});
  assert.ok(path.resolve(directory).startsWith(path.resolve(tmpdir())+path.sep));await rm(directory,{recursive:true,force:true});
 }
});
