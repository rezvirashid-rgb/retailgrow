import { data } from 'react-router';
export const loader = () => { throw data({ code: 'NOT_FOUND', message: 'The page may have moved. Search for what you need above.' }, { status: 404 }); };
export default function Missing() { return null; }
