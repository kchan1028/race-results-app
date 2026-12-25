export function notFound() {
  const error = new Error('NEXT_NOT_FOUND');
  throw error;
}
