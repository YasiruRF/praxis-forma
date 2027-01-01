# The .forma format

```json
{"forma":1,"id":"KEEP-THIS","document":{"kind":"design"}
,"pages":[
 {"id":"1:1","type":"CANVAS","name":"Page 1","width":0,"height":0,"children":[
  {"id":"1:2","type":"FRAME","name":"Poster","x":0,"y":0,"width":595,"height":842,"clipsContent":true,"fills":["#FFFFFF"],"children":[
   {"type":"TEXT","name":"Headline","x":48,"y":48,"width":499,"height":120,"text":"Open day","fontFamily":"Inter","fontWeight":700,"fontSize":64,"fills":["#111111"]}
  ]}
 ]}
]
}
```

- `x` and `y` are from the parent's top left. Later children draw over earlier ones.
- Fields at their default are left out. Any you leave out use the default.
- Types: `FRAME`, `RECTANGLE`, `ELLIPSE`, `TEXT`, `LINE`, `GROUP`, `COMPONENT`, `INSTANCE`.
- `fills` takes colours as `"#RRGGBB"`, or full records: `{"type":"SOLID","color":"#2255CC","opacity":0.5,"visible":true}`.
- `strokes` are the same with `weight` and `align` (`INSIDE`, `CENTER`, `OUTSIDE`). `cornerRadius` rounds corners.
- Text: `text`, `fontFamily`, `fontWeight`, `fontSize`, `lineHeight` (pixels), `letterSpacing`, `textAlignHorizontal` (`LEFT`, `CENTER`, `RIGHT`), `textAutoResize` (`NONE`, `HEIGHT`, `WIDTH_AND_HEIGHT`).
- Auto layout on a frame: `layoutMode` (`HORIZONTAL`, `VERTICAL`), `itemSpacing`, `paddingTop`, `paddingRight`, `paddingBottom`, `paddingLeft`, `primaryAxisAlign`, `counterAxisAlign`.
- A lock: `"lock":{"edit":"none","reason":"Approved by client"}`, or `"edit":["text","image"]` to allow only those. Kinds: `text`, `image`, `colour`, `style`, `position`, `size`, `structure`.
- Pictures sit at the end of the file by hash. Do not edit them as text. Add pictures in the app.

`forma check` names every field it does not accept, with the values it does.
