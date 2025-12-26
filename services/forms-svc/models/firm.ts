export class EmailSettings {
  subject: string;
  body: string;
}

export class FirmSettings {
  emails: Record<string, EmailSettings>;
}

export class Firm {
  id: string;
  name: string;
  email: string;
  settings?: FirmSettings;
}
