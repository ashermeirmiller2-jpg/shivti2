export const categoryStyles=`
.ct-scroll{height:100%;flex:1;min-height:0;overflow-y:auto;background:#f6f8fa;color:#172e43;font:15px system-ui;overscroll-behavior:contain}
.ct-page{box-sizing:border-box;max-width:1320px;margin:auto;padding:0 24px 225px}
.ct-page section{margin-top:34px}
.ct-page section>p,.ct-page>p{color:#53687b;line-height:1.5;margin:7px 0 17px}
.ct-page h1,.ct-page h2,.ct-page h3{font:normal 32px/1.18 Georgia,"Noto Serif Hebrew",serif;margin:0;letter-spacing:-.6px;overflow-wrap:anywhere}
.ct-page h1{font-size:clamp(32px,4vw,50px);margin:5px 0}
.ct-page h1 span{color:#12726e;margin-inline-start:10px;font-size:.84em}
.ct-page h3{font-size:24px;margin:26px 0 14px}
.ct-intro,.ct-line,.ct-tools,.ct-path,.ct-books{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.ct-intro,.ct-line{justify-content:space-between}
.ct-intro>div{min-width:0}
.ct-intro p{color:#546577;margin:6px 0;line-height:1.5}
.ct-intro small{font:750 11px system-ui;color:#126662;letter-spacing:2px}
.ct-week{background:#e1f2ef;border-radius:16px;padding:14px 19px;display:grid;gap:5px}
.ct-week a,.ct-line a,.ct-path a,.ct-page section>a{font:650 15px system-ui;color:#075d5b;text-decoration:none}
.ct-path{margin:25px 0;color:#52667a;font-size:14px}
.ct-page .ct-path+section{margin-top:16px}
.ct-tools{margin:20px 0;padding:11px;background:white;border:1px solid #e1e9ee;border-radius:18px;box-shadow:0 5px 20px #17334b05}
.ct-tools input,.ct-page select,.ct-page button{box-sizing:border-box;font:600 14px system-ui;color:#244154;background:#eef3f6;min-height:44px;border:0;border-radius:11px;max-width:100%;padding:10px 14px;cursor:pointer}
.ct-tools input{background:transparent;flex:1 1 225px;min-width:0;cursor:text;font-weight:450;font-size:16px}
.ct-page select{max-width:min(100%,280px);text-overflow:ellipsis}
.ct-page button[aria-pressed=true],.ct-page button.ct-more{background:#086864;color:#fff}
.ct-page button.ct-more{display:block;margin:24px auto;padding:13px 25px}
.ct-links,.ct-portions,.ct-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,235px),1fr));gap:13px}
.ct-grid{gap:20px;margin-top:16px;align-items:start}
.ct-links a,.ct-portions a{display:flex;align-items:center;justify-content:space-between;gap:7px;padding:17px;box-sizing:border-box;text-decoration:none;border:1px solid #dce6ec;border-radius:15px;color:#16344c;background:white;font:600 15px/1.35 system-ui;overflow-wrap:anywhere;white-space:normal}
.ct-links small,.ct-portions small{color:#526a7b;font:500 13px system-ui;flex-shrink:0}
.ct-portions a{display:block}
.ct-portions a>span{display:flex;justify-content:space-between;align-items:baseline;gap:7px;flex-wrap:wrap}
.ct-portions b{font:normal 21px Georgia,serif}
.ct-portions span[lang=he]{font:19px "Noto Serif Hebrew",serif;color:#0b716c}
.ct-portions small{display:block;margin-top:9px}
.ct-portions .ct-current{background:#e6f6f0;border-color:#60aca2}
.ct-books,.ct-links{margin-top:17px}
.ct-page .ct-books button{border-radius:30px;padding-inline:20px}
.ct-links a:hover,.ct-portions a:hover,.ct-page button:not([aria-pressed=true]):not(.ct-more):hover{background:#e5f2f1;border-color:#7bb8af}
.ct-page :is(a,button,input,select):focus-visible{outline:3px solid #26938a;outline-offset:2px}
.ct-line{margin-bottom:15px}
.ct-line h2{font-size:29px}
@media(max-width:650px){
.ct-page{padding-inline:15px}.ct-page section{margin-top:25px}.ct-links,.ct-portions{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
.ct-links a,.ct-portions a{display:block;padding:12px;font-size:14px}.ct-links small{display:block;margin-top:5px}
.ct-portions b{font-size:18px}.ct-portions span[lang=he]{font-size:16px}
.ct-page h2{font-size:25px}.ct-tools input{flex-basis:100%;padding-inline:6px}.ct-tools select{flex:1 1 115px;min-width:0}.ct-week{flex:1 1 100%}
.ct-page .ct-books button{padding-inline:12px}.ct-tools,.ct-books{gap:7px}
}
`;
