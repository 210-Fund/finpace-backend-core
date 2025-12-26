import SwaggerUI from 'swagger-ui';
import 'swagger-ui/dist/swagger-ui.css';

import spec from './spec.json';

SwaggerUI({
  dom_id: '#app',
  spec,
});