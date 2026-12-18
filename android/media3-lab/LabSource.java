package app.guuu.media3lab;

import android.net.Uri;
import androidx.media3.common.C;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.BaseDataSource;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSourceException;
import androidx.media3.datasource.DataSpec;
import java.io.IOException;

/** No network fallback. Closing a cursor permits a seek, closing the factory is final. */
@UnstableApi
public final class LabSource implements DataSource.Factory, AutoCloseable {
    private static final Uri TRACK = Uri.parse("guuu-lab:///synthetic.wav");
    private final LabTrack track = new LabTrack();

    public Uri uri() { return TRACK; }
    @Override public DataSource createDataSource() { return new Cursor(); }
    @Override public void close() { track.close(); }

    private final class Cursor extends BaseDataSource {
        private boolean opened;
        private long position;
        private long remaining;

        Cursor() { super(false); }

        @Override public long open(DataSpec request) throws IOException {
            track.checkOpen();
            if (opened || !TRACK.equals(request.uri) || request.httpMethod != DataSpec.HTTP_METHOD_GET
                    || request.httpBody != null || request.uriPositionOffset != 0) {
                throw new IOException("Unsupported request");
            }
            transferInitializing(request);
            if (request.position < 0 || request.position > LabTrack.LENGTH) {
                throw new DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE);
            }
            position = request.position;
            remaining = LabTrack.LENGTH - position;
            if (request.length != C.LENGTH_UNSET) remaining = Math.min(remaining, request.length);
            opened = true;
            transferStarted(request);
            return request.length == C.LENGTH_UNSET ? remaining : request.length;
        }

        @Override public int read(byte[] buffer, int offset, int length) throws IOException {
            track.checkOpen();
            if (!opened || length < 0) throw new IOException("Invalid read");
            if (length == 0) return 0;
            if (remaining == 0) return C.RESULT_END_OF_INPUT;
            int n = track.read(position, buffer, offset, (int) Math.min(remaining, length));
            position += n;
            remaining -= n;
            bytesTransferred(n);
            return n;
        }

        @Override public Uri getUri() { return opened ? TRACK : null; }

        @Override public void close() {
            if (opened) {
                opened = false;
                track.discard();
                transferEnded();
            }
        }
    }
}
