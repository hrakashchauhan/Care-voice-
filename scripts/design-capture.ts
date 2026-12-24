import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';
import {withServer} from './qa-server.ts';
await mkdir('.qa-artifacts',{recursive:true});
await withServer(async base=>{
const browser=await chromium.launch({channel:'chrome'});
for(const [width,height] of [[1366,768],[390,844]]){
 const page=await browser.newPage({viewport:{width,height}});
 await page.goto(base);
 await page.screenshot({path:`.qa-artifacts/after-brief-${width}.png`,fullPage:true});
 await page.getByRole('button',{name:/Start Voice Conversation/i}).first().click();
 await page.waitForTimeout(600);
 await page.screenshot({path:`.qa-artifacts/after-studio-${width}.png`});
 await page.getByRole("button",{name:/open safety pause/i}).click();
 await page.waitForTimeout(400);
 await page.screenshot({path:".qa-artifacts/after-safety-"+width+".png",fullPage:true});
 await page.getByRole("button",{name:/exit.*summary/i}).click();
 await page.screenshot({path:".qa-artifacts/after-debrief-"+width+".png",fullPage:true});
 await page.getByRole("button",{name:/view full transcript/i}).first().click();
 await page.screenshot({path:".qa-artifacts/after-review-"+width+".png",fullPage:true});
 await page.close();
}
await browser.close();
});
