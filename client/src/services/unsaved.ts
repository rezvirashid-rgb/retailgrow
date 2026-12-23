/** Whether something typed on an editing screen has not been saved yet. A write the server accepts settles it. */
let dirty = false;
export const unsaved = () => dirty;
export const setUnsaved = (v: boolean) => { dirty = v; };
