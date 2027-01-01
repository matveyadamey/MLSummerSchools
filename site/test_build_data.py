import os
import unittest
from unittest.mock import patch

import requests
from build_data import sheet
import sheets_client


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

    def test_token_reused_after_transient_disconnect_but_not_expiry(self):
        from google.auth.exceptions import RefreshError, TransportError

        with patch.dict(os.environ, GOOGLE_SERVICE_ACCOUNT_JSON='{"type":"service_account"}'), \
                patch('google.oauth2.service_account.Credentials.from_service_account_info') as create:
            self.addCleanup(sheets_client._credentials.cache_clear)
            credentials = create.return_value
            credentials.valid = False

            replies = iter([TransportError('disconnect'), 'first', 'renewed', RefreshError('invalid credentials')])

            def refresh(_):
                reply = next(replies)
                if isinstance(reply, Exception):
                    raise reply
                credentials.valid = True
                credentials.token = reply

            credentials.refresh.side_effect = refresh
            args = ('GOOGLE_SERVICE_ACCOUNT_JSON', sheets_client.READ_SCOPES)
            self.assertEqual(sheets_client._token(*args), 'first')
            self.assertEqual(sheets_client._token(*args), 'first')
            credentials.valid = False
            self.assertEqual(sheets_client._token(*args), 'renewed')
            credentials.valid = False
            with self.assertRaisesRegex(RuntimeError, 'GOOGLE_SERVICE_ACCOUNT_JSON'):
                sheets_client._token(*args)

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
