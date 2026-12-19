/** fetch() for our own API: adds the session token */
export function api(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  const token = localStorage.getItem("oc_session_token")
  if (token) headers.set("Authorization", `Bearer ${token}`)
  return fetch(url, { ...init, headers })
}

/** Shrink a picture in the browser before uploading (GIFs are left alone to keep animation) */
export async function shrinkImage(file: File, size = 384): Promise<File> {
  if (file.type === "image/gif") return file
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", 0.85))
  return blob ? new File([blob], `image.${blob.type.split("/")[1]}`, { type: blob.type }) : file
}
