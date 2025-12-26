import docusign from 'docusign-esign';
import genericConfig from './bitsy.default.json';
import { STAGE } from '../../libs/config';

const dsConfig = genericConfig[STAGE!];

class DsJwtAuth {
  async getToken(targetClientId, targetImpersonatedUserGuid, targetPrivateKey) {
    const jwtLifeSec = 10 * 60;
    const scopes = 'signature';
    const dsApi = new docusign.ApiClient();

    dsApi.setOAuthBasePath(dsConfig.authServer);

    const results = await dsApi.requestJWTUserToken(targetClientId, targetImpersonatedUserGuid, scopes, targetPrivateKey, jwtLifeSec);

    const { access_token } = results.body;
    return access_token;
  }
}

export default new DsJwtAuth();
