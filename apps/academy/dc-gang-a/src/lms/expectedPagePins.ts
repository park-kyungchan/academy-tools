/**
 * Test seam, as the expected wire hashes of examPaperWrite.ts and clinicPaperWrite.ts: other pins in place of the pinned ones, so that
 * invented page programs walk every path. A program that is left out keeps its production pin, and no name can be added or dropped.
 * The command line and the worker give none.
 */
export interface ExpectedPagePins {
 cism?:string;
 selected?:Readonly<Record<string,string>>;
 poolTab?:Readonly<Record<string,string>>;
 poolMain?:Readonly<Record<string,string>>;
 usage?:Readonly<Record<string,string>>;
}
export const expectedPins=(pinned:Readonly<Record<string,string>>,expected?:Readonly<Record<string,string>>):Readonly<Record<string,string>>=>
 Object.fromEntries(Object.entries(pinned).map(([name,pin])=>[name,expected?.[name]??pin]));
