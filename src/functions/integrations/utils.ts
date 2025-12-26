export const defaultFieldMappings = {
  wealthbox: {},
  redtail: {
    firstName: 'first_name',
    lastName: 'last_name',
    middleInitial: 'middle_name',
    dob: 'dob',
    ssn: 'tax_id',
    gender: 'gender_id',
    address: 'addresses.Address1',
    city: 'addresses.City',
    email: 'internets.Address',
    phoneNumber: 'last_name',
    state: 'addresses.State',
    zipCode: 'addresses.Zip',
  },
  salesforce: {
    firstName: 'Contact.FirstName',
    lastName: 'Contact.LastName',
    email: 'Contact.Email',
    phoneNumber: 'Contact.Phone',
    address: 'Contact.MailingStreet',
    city: 'Contact.MailingCity',
    state: 'Contact.MailingState',
    zipCode: 'Contact.MailingPostalCode',
    // birthdate: 'Contact.Birthdate', // need to parse to YYYY-MM-DD
    // ssn: 'Contact.SSN__c', // maybe salesforce doesn't have this?
  },
};
