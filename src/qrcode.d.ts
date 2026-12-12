declare module 'qrcode' {
  const qrCode: {
    toDataURL(text: string, options: { width: number; margin: number }): Promise<string>;
  };
  export default qrCode;
}
