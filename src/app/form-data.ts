/** A form can be sent with anything in it. Files and missing boxes read as empty. */
export const text = (form: FormData, name: string, longest = 1000) => {
  const value = form.get(name);
  return typeof value === "string" ? value.slice(0, longest) : "";
};
export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
