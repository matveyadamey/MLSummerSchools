import os
import unittest
from unittest.mock import patch

import requests
from build_data import sheet


class PrivateSheetTests(unittest.TestCase):
    def test_sheet_requires_service_account_secret(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(
                RuntimeError, 'GOOGLE_SERVICE_ACCOUNT_JSON'
            ):
                sheet('1179655649', ['Название школы'])

    def test_invalid_key_does_not_expose_secret(self):
        for raw in ('not-json', '{"type":"authorized_user"}', '{"type":"service_account"}'):
            with self.subTest(raw=raw), patch.dict(os.environ, GOOGLE_SERVICE_ACCOUNT_JSON=raw):
                with self.assertRaisesRegex(RuntimeError, 'GOOGLE_SERVICE_ACCOUNT_JSON') as error:
                    sheet('1', ['Название школы'])
                self.assertNotIn(raw, str(error.exception))

    def test_sheet_access_error_explains_viewer_permissions(self):
        for status in (403, 404):
            response = requests.Response()
            response.status_code = status
            with self.subTest(status=status), patch('build_data.sheet_values', side_effect=requests.HTTPError(response=response)):
                with self.assertRaisesRegex(RuntimeError, f'{status}.*Viewer'):
                    sheet('1', ['Название школы'])

    def test_empty_tab_cannot_overwrite_catalog(self):
        with patch('build_data.sheet_values', return_value=[]):
            with self.assertRaisesRegex(ValueError, 'нет заголовков'):
                sheet('1', ['Название школы'])
